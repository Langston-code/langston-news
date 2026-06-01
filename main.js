const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path');
const https = require('https');
const http = require('http');
const RSSParser = require('rss-parser');

// Persistent session for authentication
let authSession;

// Authentication state
const authState = {
  economist: false,
  ft: false,
  bloomberg: false
};

// Login URLs for each service
const LOGIN_URLS = {
  // Economist - open homepage so user can click "Log in" naturally
  // Direct login URLs have OAuth issues with embedded browsers
  economist: 'https://www.economist.com/',
  // Use FT's direct login page which supports email/password without Google OAuth
  ft: 'https://www.ft.com/login',
  // Bloomberg - open homepage for natural login flow
  bloomberg: 'https://www.bloomberg.com/'
};

// URLs that indicate successful login (must NOT match login pages)
const SUCCESS_PATTERNS = {
  economist: [
    /economist\.com\/?$/,
    /economist\.com\/weeklyedition/,
    /economist\.com\/leaders/,
    /economist\.com\/[a-z-]+\/\d{4}/  // Article URLs like /business/2024/...
  ],
  ft: [
    /ft\.com\/?$/,
    /ft\.com\/myft/,
    /ft\.com\/content\//
  ],
  bloomberg: [
    /bloomberg\.com\/?$/,
    /bloomberg\.com\/news\//,
    /bloomberg\.com\/markets/,
    /bloomberg\.com\/[a-z-]+\/articles\//  // Article URLs
  ]
};

// URLs that are login pages (should NOT trigger success)
const LOGIN_PAGE_PATTERNS = {
  economist: [/\/login/, /\/signup/, /\/register/, /\/auth/, /authenticate/, /myaccount\.economist\.com/, /identity\.economist\.com/],
  ft: [/\/login/, /\/signup/, /\/register/, /\/auth/, /accounts\.ft\.com/],
  bloomberg: [/\/login/, /\/signup/, /\/register/, /\/auth/, /\/account/]
};

const parser = new RSSParser({
  customFields: {
    item: ['media:content', 'media:thumbnail', 'content:encoded']
  },
  headers: {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'application/rss+xml, application/xml, text/xml, */*'
  },
  timeout: 10000
});

// RSS Feed configuration
const FEEDS = {
  economist: {
    name: 'The Economist',
    feeds: [
      { name: 'Latest', url: 'https://www.economist.com/latest/rss.xml' },
      { name: 'Leaders', url: 'https://www.economist.com/leaders/rss.xml' },
      { name: 'Finance & Economics', url: 'https://www.economist.com/finance-and-economics/rss.xml' },
      { name: 'Business', url: 'https://www.economist.com/business/rss.xml' },
      { name: 'Science & Tech', url: 'https://www.economist.com/science-and-technology/rss.xml' },
      { name: 'Britain', url: 'https://www.economist.com/britain/rss.xml' },
      { name: 'Asia', url: 'https://www.economist.com/asia/rss.xml' },
      { name: 'Culture', url: 'https://www.economist.com/culture/rss.xml' }
    ]
  },
  ft: {
    name: 'Financial Times',
    feeds: [
      { name: 'Home', url: 'https://www.ft.com/rss/home' },
      { name: 'Markets', url: 'https://www.ft.com/markets?format=rss' },
      { name: 'Companies', url: 'https://www.ft.com/companies?format=rss' },
      { name: 'World', url: 'https://www.ft.com/world?format=rss' },
      { name: 'Opinion', url: 'https://www.ft.com/opinion?format=rss' },
      { name: 'Technology', url: 'https://www.ft.com/technology?format=rss' },
      { name: 'Climate', url: 'https://www.ft.com/climate-capital?format=rss' }
    ]
  },
  bloomberg: {
    name: 'Bloomberg',
    feeds: [
      { name: 'Markets', url: 'https://feeds.bloomberg.com/markets/news.rss' },
      { name: 'Technology', url: 'https://feeds.bloomberg.com/technology/news.rss' },
      { name: 'Politics', url: 'https://feeds.bloomberg.com/politics/news.rss' },
      { name: 'Wealth', url: 'https://feeds.bloomberg.com/wealth/news.rss' },
      { name: 'Business', url: 'https://feeds.bloomberg.com/bview/news.rss' },
      { name: 'Economics', url: 'https://feeds.bloomberg.com/economics/news.rss' }
    ]
  }
};

let mainWindow;
let loginWindows = {};
let pendingUrl = null; // URL to open on launch (from argv or open-url event)

// Initialize persistent session
function initAuthSession() {
  authSession = session.fromPartition('persist:langston-news');

  // Set user agent for the auth session
  authSession.webRequest.onBeforeSendHeaders((details, callback) => {
    details.requestHeaders['User-Agent'] = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    callback({ requestHeaders: details.requestHeaders });
  });
}

// Open login window for a service
function openLoginWindow(service) {
  if (loginWindows[service]) {
    loginWindows[service].focus();
    return;
  }

  const loginWindow = new BrowserWindow({
    width: 900,
    height: 700,
    parent: mainWindow,
    modal: false,
    title: `Login to ${service === 'economist' ? 'The Economist' : 'Financial Times'}`,
    webPreferences: {
      partition: 'persist:langston-news',
      nodeIntegration: false,
      contextIsolation: true,
      // These settings help with OAuth compatibility
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });

  loginWindows[service] = loginWindow;

  // Set a standard Chrome user agent to avoid being blocked
  loginWindow.webContents.setUserAgent(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  );

  // Open DevTools for debugging login issues
  loginWindow.webContents.openDevTools();

  loginWindow.loadURL(LOGIN_URLS[service]);

  // Log all navigation for debugging
  loginWindow.webContents.on('did-navigate', (event, url) => {
    console.log(`[${service}] Navigated to:`, url);

    // If redirected to Google OAuth, navigate back and show message
    // Google blocks embedded browsers, so users must use email/password
    if (url.includes('accounts.google.com') || url.includes('appleid.apple.com')) {
      loginWindow.webContents.goBack();
      require('electron').dialog.showMessageBox(loginWindow, {
        type: 'info',
        title: 'Use Email Login',
        message: 'Social sign-in is not supported in desktop apps.',
        detail: 'Please use the email/password login option instead.'
      });
      return;
    }
    checkLoginSuccess(service, url, loginWindow);
  });

  // Log any errors
  loginWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    console.log(`[${service}] Failed to load:`, errorCode, errorDescription, validatedURL);
  });

  loginWindow.webContents.on('console-message', (event, level, message) => {
    console.log(`[${service} console]:`, message);
  });

  loginWindow.webContents.on('did-navigate-in-page', (event, url) => {
    checkLoginSuccess(service, url, loginWindow);
  });

  loginWindow.on('closed', () => {
    delete loginWindows[service];
    // Check auth status after window closes
    checkAuthStatus(service);
  });
}

// Check if navigation URL indicates successful login
function checkLoginSuccess(service, url, loginWindow) {
  // First check if we're still on a login page - if so, don't close
  const loginPatterns = LOGIN_PAGE_PATTERNS[service];
  for (const pattern of loginPatterns) {
    if (pattern.test(url)) {
      console.log(`[${service}] Still on login page:`, url);
      return; // Still on login page, don't close
    }
  }

  // Now check if we've successfully navigated away from login
  const successPatterns = SUCCESS_PATTERNS[service];
  for (const pattern of successPatterns) {
    if (pattern.test(url)) {
      console.log(`[${service}] Login successful, navigated to:`, url);
      authState[service] = true;
      mainWindow.webContents.send('auth-status-changed', { service, authenticated: true });
      setTimeout(() => {
        if (loginWindow && !loginWindow.isDestroyed()) {
          loginWindow.close();
        }
      }, 1000);
      return;
    }
  }
}

// Check authentication status by looking for auth cookies
async function checkAuthStatus(service) {
  if (!authSession) return false;

  const cookies = await authSession.cookies.get({});

  let isAuthenticated = false;

  if (service === 'economist') {
    // Check for Economist auth cookies - look for common auth cookie patterns
    const economistCookies = cookies.filter(c => c.domain.includes('economist.com'));
    console.log('Economist cookies:', economistCookies.map(c => c.name));
    isAuthenticated = economistCookies.some(c =>
      c.name.includes('auth') ||
      c.name.includes('session') ||
      c.name.includes('token') ||
      c.name === 'ec_user' ||
      c.name === 'ec_id' ||
      c.name.startsWith('_') // Many auth cookies start with underscore
    );
  } else if (service === 'ft') {
    // Check for FT auth cookies
    const ftCookies = cookies.filter(c => c.domain.includes('ft.com'));
    console.log('FT cookies:', ftCookies.map(c => c.name));
    // Look for FTClientSessionId or sessionId which indicate a logged-in user
    isAuthenticated = ftCookies.some(c =>
      c.name === 'FTClientSessionId' ||
      c.name === 'sessionId' ||
      c.name.includes('FTSession')
    );
  } else if (service === 'bloomberg') {
    // Check for Bloomberg auth cookies
    const bloombergCookies = cookies.filter(c => c.domain.includes('bloomberg.com'));
    console.log('Bloomberg cookies:', bloombergCookies.map(c => c.name));
    isAuthenticated = bloombergCookies.some(c =>
      c.name.includes('auth') ||
      c.name.includes('session') ||
      c.name.includes('token') ||
      c.name === 'bb_user' ||
      c.name.includes('bbg')
    );
  }

  authState[service] = isAuthenticated;

  // Notify renderer of status change
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('auth-status-changed', { service, authenticated: isAuthenticated });
  }

  return isAuthenticated;
}

// Logout from a service
async function logout(service) {
  if (!authSession) return;

  const domain = service === 'economist' ? '.economist.com'
               : service === 'ft' ? '.ft.com'
               : '.bloomberg.com';

  // Get all cookies for the domain
  const cookies = await authSession.cookies.get({ domain });

  // Remove each cookie
  for (const cookie of cookies) {
    const url = `https://${cookie.domain.replace(/^\./, '')}${cookie.path}`;
    await authSession.cookies.remove(url, cookie.name);
  }

  authState[service] = false;
  mainWindow.webContents.send('auth-status-changed', { service, authenticated: false });
}

// Note: Articles are now loaded directly in a webview in the renderer process
// This uses the same partition 'persist:langston-news' so cookies are shared

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#f5f5f5',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      webviewTag: true
    }
  });

  mainWindow.loadFile('index.html');

  // Open DevTools in development
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }
}

// Custom fetch with headers to avoid 403 errors
function fetchWithHeaders(urlString) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(urlString);
    const protocol = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/rss+xml, application/xml, text/xml, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        'Host': parsedUrl.hostname
      }
    };

    const req = protocol.request(options, (res) => {
      // Handle redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        let redirectUrl = res.headers.location;
        // Handle relative redirects
        if (!redirectUrl.startsWith('http')) {
          redirectUrl = `${parsedUrl.protocol}//${parsedUrl.hostname}${redirectUrl}`;
        }
        return fetchWithHeaders(redirectUrl).then(resolve).catch(reject);
      }

      if (res.statusCode !== 200) {
        reject(new Error(`Status code ${res.statusCode}`));
        return;
      }

      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
      res.on('error', reject);
    });

    req.on('error', reject);
    req.end();
  });
}

// Fetch RSS feeds
async function fetchFeed(url) {
  try {
    const xmlData = await fetchWithHeaders(url);
    const feed = await parser.parseString(xmlData);
    return feed.items.map(item => ({
      title: item.title,
      link: item.link,
      pubDate: item.pubDate,
      content: item.contentSnippet || item.content || item['content:encoded'] || '',
      source: url.includes('economist') ? 'economist' : url.includes('bloomberg') ? 'bloomberg' : 'ft'
    }));
  } catch (error) {
    console.error(`Error fetching feed ${url}:`, error.message);
    return [];
  }
}

async function fetchAllFeeds(source = 'all') {
  const results = {
    economist: [],
    ft: [],
    bloomberg: []
  };

  const fetchPromises = [];

  if (source === 'all' || source === 'economist') {
    for (const feed of FEEDS.economist.feeds) {
      fetchPromises.push(
        fetchFeed(feed.url).then(items => {
          items.forEach(item => item.category = feed.name);
          results.economist.push(...items);
        })
      );
    }
  }

  if (source === 'all' || source === 'ft') {
    for (const feed of FEEDS.ft.feeds) {
      fetchPromises.push(
        fetchFeed(feed.url).then(items => {
          items.forEach(item => item.category = feed.name);
          results.ft.push(...items);
        })
      );
    }
  }

  if (source === 'all' || source === 'bloomberg') {
    for (const feed of FEEDS.bloomberg.feeds) {
      fetchPromises.push(
        fetchFeed(feed.url).then(items => {
          items.forEach(item => item.category = feed.name);
          results.bloomberg.push(...items);
        })
      );
    }
  }

  await Promise.all(fetchPromises);

  // Remove duplicates and sort by date
  results.economist = dedupeAndSort(results.economist);
  results.ft = dedupeAndSort(results.ft);
  results.bloomberg = dedupeAndSort(results.bloomberg);

  return results;
}

function dedupeAndSort(items) {
  const seen = new Set();
  return items
    .filter(item => {
      if (seen.has(item.link)) return false;
      seen.add(item.link);
      return true;
    })
    .sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
}

// IPC handlers
ipcMain.handle('fetch-feeds', async (event, source) => {
  return await fetchAllFeeds(source);
});

ipcMain.handle('get-feed-config', () => {
  return FEEDS;
});

ipcMain.handle('open-external', (event, url) => {
  const { shell } = require('electron');
  shell.openExternal(url);
});

// Note: Articles are now loaded directly in a webview in the renderer
// The webview uses the same partition 'persist:langston-news' for shared cookies

// Authentication IPC handlers
ipcMain.handle('open-login', (event, service) => {
  openLoginWindow(service);
});

ipcMain.handle('logout', async (event, service) => {
  await logout(service);
});

ipcMain.handle('get-auth-status', async () => {
  await checkAuthStatus('economist');
  await checkAuthStatus('ft');
  return authState;
});

// Debug: Get all cookies for a service
ipcMain.handle('debug-cookies', async (event, service) => {
  if (!authSession) return [];
  const domain = service === 'economist' ? 'economist.com' : 'ft.com';
  const cookies = await authSession.cookies.get({});
  return cookies
    .filter(c => c.domain.includes(domain))
    .map(c => ({ name: c.name, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly }));
});

// Fetch article HTML with proper headers
function fetchArticleHtml(urlString) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(urlString);
    const protocol = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        'Host': parsedUrl.hostname
      }
    };

    const req = protocol.request(options, (res) => {
      // Handle redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        let redirectUrl = res.headers.location;
        if (!redirectUrl.startsWith('http')) {
          redirectUrl = `${parsedUrl.protocol}//${parsedUrl.hostname}${redirectUrl}`;
        }
        return fetchArticleHtml(redirectUrl).then(resolve).catch(reject);
      }

      if (res.statusCode !== 200) {
        reject(new Error(`Status code ${res.statusCode}`));
        return;
      }

      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
      res.on('error', reject);
    });

    req.on('error', reject);
    req.end();
  });
}

// Check process.argv for a URL argument (e.g., electron . "https://...")
function extractUrlFromArgv() {
  // Skip electron binary and script path; look for a URL in remaining args
  const args = process.argv.slice(process.defaultApp ? 2 : 1);
  return args.find(arg => arg.startsWith('http://') || arg.startsWith('https://')) || null;
}

// Send a URL to the renderer to load in the webview
function sendUrlToRenderer(url) {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    mainWindow.webContents.send('open-url', url);
    pendingUrl = null;
  } else {
    // Window not ready yet; store for later
    pendingUrl = url;
  }
}

// IPC handler: renderer asks if there's a pending URL on startup
ipcMain.handle('get-pending-url', () => {
  const url = pendingUrl;
  pendingUrl = null;
  return url;
});

// App lifecycle
app.setName('Langston News');

// macOS: handle open-url event (e.g., from `open -a "Langston News" "https://..."`)
app.on('open-url', (event, url) => {
  event.preventDefault();
  sendUrlToRenderer(url);
});

// Check argv before app is ready (captures the URL early)
pendingUrl = extractUrlFromArgv();

app.whenReady().then(() => {
  // Initialize persistent auth session
  initAuthSession();

  // Set a permissive user agent for the default session
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    details.requestHeaders['User-Agent'] = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    callback({ requestHeaders: details.requestHeaders });
  });

  createWindow();

  // Check auth status on startup
  checkAuthStatus('economist');
  checkAuthStatus('ft');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

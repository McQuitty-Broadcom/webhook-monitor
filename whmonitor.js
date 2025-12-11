// webhook-file-watcher.js

const fs = require('fs');
const path = require('path');
const chokidar = require('chokidar');
const axios = require('axios');
require('dotenv').config();

// ==================== CONFIGURATION ====================
const WATCH_FOLDER = process.env.WATCH_FOLDER || './hooks';
const WEBHOOK_URL = process.env.WEBHOOK_URL || 'http://10.252.104.137:9999/generic-webhook-trigger/invoke?token=test';
const POLL_INTERVAL = parseInt(process.env.POLL_INTERVAL) || 1000; // ms
const PROCESSED_FOLDER = process.env.PROCESSED_FOLDER || './processed';
const FAILED_FOLDER = process.env.FAILED_FOLDER || './failed';
const FILE_EXTENSIONS = (process.env.FILE_EXTENSIONS || '.txt,.json,.csv').split(',');

// Ensure required directories exist
[PROCESSED_FOLDER, FAILED_FOLDER].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    console.log(`Created directory: ${dir}`);
  }
});

// Ensure watch folder exists
if (!fs.existsSync(WATCH_FOLDER)) {
  fs.mkdirSync(WATCH_FOLDER, { recursive: true });
  console.log(`Created watch directory: ${WATCH_FOLDER}`);
}

// ==================== WEBHOOK SENDER ====================
async function sendToWebhook(filePath, content) {
  try {
    const payload = {
      filename: path.basename(filePath),
      timestamp: new Date().toISOString(),
      filePath: filePath,
      content: content
    };

    console.log(`Sending ${path.basename(filePath)} to webhook...`);
    
    const response = await axios.post(WEBHOOK_URL, payload, {
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
        // Add authentication if needed
        // 'Authorization': `Bearer ${process.env.WEBHOOK_TOKEN}`
      }
    });

    console.log(`Webhook sent successfully for ${path.basename(filePath)} | Status: ${response.status}`);
    return true;
  } catch (error) {
    console.error(`Failed to send webhook for ${path.basename(filePath)}:`, 
      error.response?.data || error.message || error);
    return false;
  }
}

// ==================== FILE PROCESSOR ====================
async function processFile(filePath) {
  const filename = path.basename(filePath);
  console.log(`New file detected: ${filename}`);

  // Optional: Filter by file extension
//   const ext = path.extname(filePath).toLowerCase();
//   if (FILE_EXTENSIONS.length > 0 && !FILE_EXTENSIONS.includes(ext)) {
//     console.log(`Skipping file with unsupported extension: ${ext}`);
//     return;
//   }

  try {
    // Read file content
    const content = await fs.promises.readFile(filePath, 'utf8');

    // Send to webhook
    const success = await sendToWebhook(filePath, content);

    // Move file based on result
    const targetFolder = success ? PROCESSED_FOLDER : FAILED_FOLDER;
    const targetPath = path.join(targetFolder, filename);

    await fs.promises.rename(filePath, targetPath);
    console.log(`File moved to ${targetFolder}: ${filename}`);

    // Optional: Delete original if you don't want to keep processed files
    // await fs.promises.unlink(filePath);

  } catch (error) {
    console.error(`Error processing file ${filename}:`, error.message);
    
    // Move to failed folder on error
    try {
      const failedPath = path.join(FAILED_FOLDER, filename);
      await fs.promises.rename(filePath, failedPath);
      console.log(`Moved failed file to ${FAILED_FOLDER}`);
    } catch (moveError) {
      console.error(`Could not move failed file: ${moveError.message}`);
    }
  }
}

// ==================== WATCHER SETUP ====================
const watcher = chokidar.watch(WATCH_FOLDER, {
  ignored: /^\./, // ignore dotfiles
  persistent: true,
  ignoreInitial: false, // Set to true if you don't want to process existing files on startup
  awaitWriteFinish: {
    stabilityThreshold: 2000,
    pollInterval: 100
  },
  depth: 0 // Only watch the top level (change if you want subdirectories)
});

console.log(`Watching for new files in: ${path.resolve(WATCH_FOLDER)}`);
console.log(`Webhook URL: ${WEBHOOK_URL}`);
console.log('File watcher started...');

watcher
  .on('add', filePath => {
    // Only process actual files (not directories will also trigger 'add')
    fs.stat(filePath, (err, stats) => {
      if (err) {
        console.error('Error reading file stats:', err);
        return;
      }
      if (stats.isFile()) {
        processFile(filePath);
      }
    });
  })
  .on('error', error => console.error(`Watcher error: ${error}`))
  .on('ready', () => console.log('Initial scan complete. Ready for changes.'));

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down gracefully...');
  watcher.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\nShutting down gracefully...');
  watcher.close();
  process.exit(0);
});
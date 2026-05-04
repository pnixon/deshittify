#!/usr/bin/env node

'use strict';

const { Command } = require('commander');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

const program = new Command();

const DEFAULT_FEED_PATH = path.resolve(process.cwd(), 'feed.json');

function loadFeed(feedPath = DEFAULT_FEED_PATH) {
  if (!fs.existsSync(feedPath)) {
    console.error(`No feed.json found at ${feedPath}. Run: signal init`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(feedPath, 'utf8'));
}

function saveFeed(feed, feedPath = DEFAULT_FEED_PATH) {
  fs.writeFileSync(feedPath, JSON.stringify(feed, null, 2) + '\n', 'utf8');
}

function generateGuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback for Node < 19
  const { randomUUID } = require('crypto');
  return randomUUID();
}

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    client.get(url, { headers: { 'User-Agent': 'signal-cli/1.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchUrl(res.headers.location).then(resolve).catch(reject);
      }
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`Invalid JSON from ${url}: ${e.message}`)); }
      });
    }).on('error', reject);
  });
}

function relativeTime(isoDate) {
  const diff = Date.now() - new Date(isoDate).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function printPost(post, feed) {
  const handle = feed?.meta?.handle ?? '(unknown)';
  const time = relativeTime(post.created_at);
  const tags = (post.tags ?? []).map((t) => `#${t}`).join(' ');

  if (post.type === 'boost') {
    console.log(`\n⬆  ${handle} boosted ${post.boost_of.guid} from ${post.boost_of.feed_url}`);
  } else {
    const typeMarker = post.type === 'reply' ? '↩ ' : post.type === 'link' ? '🔗 ' : '';
    console.log(`\n${typeMarker}${handle}  ${time}`);
    if (post.content) console.log(`   ${post.content}`);
    if (post.url) console.log(`   ${post.url}`);
    if (post.reply_to) console.log(`   (reply to: ${post.reply_to})`);
    if (tags) console.log(`   ${tags}`);
  }
}

// ─── init ────────────────────────────────────────────────────────────────────

program
  .command('init')
  .description('Create a new feed.json scaffold')
  .option('-o, --output <path>', 'output path', DEFAULT_FEED_PATH)
  .action((opts) => {
    if (fs.existsSync(opts.output)) {
      console.error(`${opts.output} already exists. Delete it first to reinitialise.`);
      process.exit(1);
    }
    const scaffold = {
      ansybl: '1.0',
      type: 'signal-feed',
      meta: {
        author: 'Your Name',
        handle: '@you',
        bio: null,
        avatar: null,
        feed_url: 'https://example.com/signal.json',
        follows: []
      },
      posts: []
    };
    fs.writeFileSync(opts.output, JSON.stringify(scaffold, null, 2) + '\n', 'utf8');
    console.log(`Created ${opts.output}`);
  });

// ─── post ─────────────────────────────────────────────────────────────────────

program
  .command('post <text>')
  .description('Append a new short_text post')
  .option('-t, --tags <tags>', 'comma-separated tags')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .action((text, opts) => {
    if (text.length > 280) {
      console.error('Post exceeds 280 characters.');
      process.exit(1);
    }
    const feed = loadFeed(opts.feed);
    const tags = opts.tags ? opts.tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10) : [];
    const post = {
      guid: generateGuid(),
      type: 'short_text',
      content: text,
      created_at: new Date().toISOString(),
      tags: tags.length ? tags : null,
      reply_to: null,
      boost_of: null
    };
    feed.posts.unshift(post);
    saveFeed(feed, opts.feed);
    console.log(`Posted: ${post.guid}`);
  });

// ─── follow ───────────────────────────────────────────────────────────────────

program
  .command('follow <feed_url>')
  .description('Add a feed URL to meta.follows')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .action((feedUrl, opts) => {
    const feed = loadFeed(opts.feed);
    if (!feed.meta.follows) feed.meta.follows = [];
    if (feed.meta.follows.includes(feedUrl)) {
      console.log(`Already following ${feedUrl}`);
      return;
    }
    feed.meta.follows.push(feedUrl);
    saveFeed(feed, opts.feed);
    console.log(`Now following ${feedUrl}`);
  });

// ─── boost ────────────────────────────────────────────────────────────────────

program
  .command('boost <feed_url> <guid>')
  .description('Boost a post from another feed')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .action((feedUrl, guid, opts) => {
    const feed = loadFeed(opts.feed);
    const post = {
      guid: generateGuid(),
      type: 'boost',
      content: null,
      created_at: new Date().toISOString(),
      tags: null,
      reply_to: null,
      boost_of: { guid, feed_url: feedUrl }
    };
    feed.posts.unshift(post);
    saveFeed(feed, opts.feed);
    console.log(`Boosted ${guid} from ${feedUrl}`);
  });

// ─── feed ─────────────────────────────────────────────────────────────────────

program
  .command('feed')
  .description('Display your timeline')
  .option('--merge', 'fetch and merge all followed feeds')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .option('-n, --limit <n>', 'max posts to show', '50')
  .action(async (opts) => {
    const localFeed = loadFeed(opts.feed);
    const allEntries = localFeed.posts.map((p) => ({ post: p, feed: localFeed }));

    if (opts.merge) {
      const follows = localFeed.meta.follows ?? [];
      if (follows.length === 0) {
        console.log('No feeds followed yet. Use: signal follow <url>');
      }
      for (const url of follows) {
        try {
          process.stderr.write(`Fetching ${url}...\n`);
          const remote = await fetchUrl(url);
          if (remote.posts) {
            for (const p of remote.posts) allEntries.push({ post: p, feed: remote });
          }
        } catch (e) {
          process.stderr.write(`  failed: ${e.message}\n`);
        }
      }
    }

    const limit = parseInt(opts.limit, 10) || 50;
    allEntries
      .sort((a, b) => new Date(b.post.created_at) - new Date(a.post.created_at))
      .slice(0, limit)
      .forEach(({ post, feed }) => printPost(post, feed));

    console.log('');
  });

program
  .name('signal')
  .description('Signal — short-text social on Ansybl')
  .version('1.0.0');

program.parse(process.argv);

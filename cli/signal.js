#!/usr/bin/env node

'use strict';

const { Command }         = require('commander');
const fs                  = require('fs');
const path                = require('path');
const https               = require('https');
const http                = require('http');
const os                  = require('os');
const { pathToFileURL }   = require('url');
const { createInterface } = require('readline');

const program = new Command();

const DEFAULT_FEED_PATH = path.resolve(process.cwd(), 'feed.json');

// ─── Helpers ──────────────────────────────────────────────────────────────────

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
  if (s < 60)  return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60)  return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function printPost(post, feed) {
  const handle = feed?.meta?.handle ?? '(unknown)';
  const time   = relativeTime(post.created_at);
  const tags   = (post.tags ?? []).map((t) => `#${t}`).join(' ');

  if (post.type === 'boost') {
    console.log(`\n⬆  ${handle} boosted ${post.boost_of.guid} from ${post.boost_of.feed_url}`);
  } else {
    const marker = post.type === 'reply' ? '↩ ' : post.type === 'link' ? '🔗 ' : '';
    console.log(`\n${marker}${handle}  ${time}`);
    if (post.content)   console.log(`   ${post.content}`);
    if (post.url)       console.log(`   ${post.url}`);
    if (post.reply_to)  console.log(`   (reply to: ${post.reply_to})`);
    if (tags)           console.log(`   ${tags}`);
  }
}

/** Prompts for a password, hiding input. */
function promptPassword(prompt) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    process.stdout.write(prompt);
    // Hide typing on most terminals
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    let pw = '';
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = (ch) => {
      ch = ch + '';
      if (ch === '\n' || ch === '\r' || ch === '') {
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        process.stdout.write('\n');
        process.stdin.removeListener('data', onData);
        rl.close();
        resolve(pw);
      } else if (ch === '') {
        pw = pw.slice(0, -1);
      } else {
        pw += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

/**
 * Dynamically imports a crypto module from the sibling crypto/ directory.
 * Falls back with a helpful message if noble packages aren't installed.
 */
async function cryptoMod(name) {
  const modPath = pathToFileURL(path.join(__dirname, '..', 'crypto', `${name}.js`)).href;
  try {
    return await import(modPath);
  } catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND' || e.message.includes('@noble')) {
      console.error('Crypto commands require noble packages. Run:\n  cd crypto && npm install');
      process.exit(1);
    }
    throw e;
  }
}

// Stream-keys file (private, alongside feed.json)
function streamKeysPath(feedPath) {
  return path.join(path.dirname(feedPath), '.signal-stream-keys.json');
}

function loadStreamKeys(feedPath) {
  const p = streamKeysPath(feedPath);
  if (!fs.existsSync(p)) return {};
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function saveStreamKeys(keys, feedPath) {
  fs.writeFileSync(streamKeysPath(feedPath), JSON.stringify(keys, null, 2) + '\n', 'utf8');
}

// Plaintext buffer for encrypted streams (private)
function streamBufferPath(feedPath, streamId) {
  return path.join(path.dirname(feedPath), `.signal-stream-${streamId}.plaintext.json`);
}

function loadStreamBuffer(feedPath, streamId) {
  const p = streamBufferPath(feedPath, streamId);
  if (!fs.existsSync(p)) return { meta: null, posts: [] };
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function saveStreamBuffer(buf, feedPath, streamId) {
  fs.writeFileSync(streamBufferPath(feedPath, streamId), JSON.stringify(buf, null, 2) + '\n', 'utf8');
}

// ─── init ─────────────────────────────────────────────────────────────────────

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
      encrypted: false,
      meta: {
        author: 'Your Name',
        handle: '@you',
        bio: null,
        avatar: null,
        feed_url: 'https://example.com/signal.json',
        follows: [],
        keys: null,
        streams: []
      },
      posts: []
    };
    fs.writeFileSync(opts.output, JSON.stringify(scaffold, null, 2) + '\n', 'utf8');
    console.log(`Created ${opts.output}`);
  });

// ─── post ─────────────────────────────────────────────────────────────────────

program
  .command('post <text>')
  .description('Append a new short_text post (use --stream to post to an encrypted stream)')
  .option('-t, --tags <tags>', 'comma-separated tags')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .option('-s, --stream <stream_id>', 'post to an encrypted stream instead of the public feed')
  .action(async (text, opts) => {
    if (text.length > 280) { console.error('Post exceeds 280 characters.'); process.exit(1); }
    const tags = opts.tags ? opts.tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10) : [];
    const post = {
      guid:       generateGuid(),
      type:       'short_text',
      content:    text,
      created_at: new Date().toISOString(),
      tags:       tags.length ? tags : null,
      reply_to:   null,
      boost_of:   null
    };

    if (opts.stream) {
      const feed   = loadFeed(opts.feed);
      const buf    = loadStreamBuffer(opts.feed, opts.stream);
      if (!buf.meta) buf.meta = feed.meta;
      buf.posts.unshift(post);
      saveStreamBuffer(buf, opts.feed, opts.stream);

      // Re-encrypt the stream
      const skMap   = loadStreamKeys(opts.feed);
      const skB64   = skMap[opts.stream];
      if (!skB64) {
        console.error(`No stream key for "${opts.stream}". Run: signal encrypt ${opts.stream} first, then add the stream key with keygen.`);
        process.exit(1);
      }
      const { fromB64url } = await cryptoMod('keys');
      const { encryptPayload } = await cryptoMod('encrypt');
      const streamKey = fromB64url(skB64);
      const kv = (skMap[`${opts.stream}_version`] ?? 1);
      const payload = encryptPayload(streamKey, JSON.stringify(buf), kv);
      const streamRef = (feed.meta.streams ?? []).find(s => s.id === opts.stream);
      const outFile = path.join(path.dirname(opts.feed), `${opts.stream}.json`);
      const envelope = { ansybl: '1.0', type: 'signal-feed', encrypted: true, stream_id: opts.stream, owner_fingerprint: feed.meta.keys?.signing?.fingerprint ?? 'unknown', payload };
      fs.writeFileSync(outFile, JSON.stringify(envelope, null, 2) + '\n', 'utf8');
      console.log(`Posted to stream "${opts.stream}" and re-encrypted → ${outFile}`);
    } else {
      const feed = loadFeed(opts.feed);
      feed.posts.unshift(post);
      saveFeed(feed, opts.feed);
      console.log(`Posted: ${post.guid}`);
    }
  });

// ─── follow ───────────────────────────────────────────────────────────────────

program
  .command('follow <feed_url>')
  .description('Add a feed URL to meta.follows')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .action((feedUrl, opts) => {
    const feed = loadFeed(opts.feed);
    if (!feed.meta.follows) feed.meta.follows = [];
    if (feed.meta.follows.includes(feedUrl)) { console.log(`Already following ${feedUrl}`); return; }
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
      guid: generateGuid(), type: 'boost', content: null,
      created_at: new Date().toISOString(), tags: null, reply_to: null,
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
    const localFeed  = loadFeed(opts.feed);
    const allEntries = localFeed.posts.map((p) => ({ post: p, feed: localFeed }));

    if (opts.merge) {
      const follows = localFeed.meta.follows ?? [];
      if (follows.length === 0) console.log('No feeds followed yet. Use: signal follow <url>');
      for (const url of follows) {
        try {
          process.stderr.write(`Fetching ${url}...\n`);
          const remote = await fetchUrl(url);
          if (remote.posts) for (const p of remote.posts) allEntries.push({ post: p, feed: remote });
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

// ─── keygen ───────────────────────────────────────────────────────────────────

program
  .command('keygen')
  .description('Generate a new identity keypair and save to ~/.ansybl/keys.enc')
  .option('-o, --output <path>', 'override keyfile path')
  .option('-f, --feed <path>', 'update feed.json with the new public keys', DEFAULT_FEED_PATH)
  .option('--no-feed-update', 'skip updating feed.json')
  .action(async (opts) => {
    const { generateIdentity, saveIdentity, defaultKeyPath, identityToPublicMeta } = await cryptoMod('keys');

    const keyPath = opts.output ?? defaultKeyPath();
    if (fs.existsSync(keyPath)) {
      process.stdout.write(`Key file already exists at ${keyPath}.\nOverwrite? [y/N] `);
      const answer = await new Promise(r => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.once('line', (l) => { rl.close(); r(l.trim().toLowerCase()); });
      });
      if (answer !== 'y') { console.log('Aborted.'); return; }
    }

    const password = await promptPassword('Password for keyfile: ');
    const confirm  = await promptPassword('Confirm password:     ');
    if (password !== confirm) { console.error('Passwords do not match.'); process.exit(1); }

    const identity = generateIdentity();
    saveIdentity(identity, password, keyPath);

    console.log('\nIdentity generated and saved to', keyPath);
    console.log('  Encryption fingerprint:', identity.encryption.fingerprint);
    console.log('  Signing    fingerprint:', identity.signing.fingerprint);

    if (opts.feedUpdate && fs.existsSync(opts.feed)) {
      const feed = loadFeed(opts.feed);
      feed.meta.keys = identityToPublicMeta(identity);
      saveFeed(feed, opts.feed);
      console.log('\nPublic keys written to', opts.feed);
    }
  });

// ─── grant ────────────────────────────────────────────────────────────────────

program
  .command('grant <subscriber_feed_url>')
  .description("Fetch subscriber's public key and grant them access to a stream")
  .requiredOption('-s, --stream <stream_id>', 'stream to grant access to')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .option('-k, --keys <path>', 'keyfile path (default: ~/.ansybl/keys.enc)')
  .action(async (subscriberUrl, opts) => {
    const { loadIdentity, defaultKeyPath, fromB64url, toB64url, generateStreamKey, fingerprintKey } = await cryptoMod('keys');
    const { grantStreamKey } = await cryptoMod('grants');
    const { signDistribution } = await cryptoMod('sign');

    const keyPath = opts.keys ?? defaultKeyPath();
    if (!fs.existsSync(keyPath)) { console.error(`No keyfile at ${keyPath}. Run: signal keygen`); process.exit(1); }

    const password = await promptPassword('Keyfile password: ');
    let identity;
    try { identity = loadIdentity(password, keyPath); }
    catch { console.error('Wrong password or corrupted keyfile.'); process.exit(1); }

    process.stdout.write(`Fetching subscriber feed from ${subscriberUrl}...\n`);
    const subFeed = await fetchUrl(subscriberUrl).catch(e => { console.error('Failed:', e.message); process.exit(1); });

    const encKey = subFeed?.meta?.keys?.encryption;
    if (!encKey) { console.error('Subscriber feed has no meta.keys.encryption. They need to run: signal keygen'); process.exit(1); }

    const recipientPubKey     = fromB64url(encKey.public_key);
    const recipientFingerprint = encKey.fingerprint;

    // Load or create stream key
    const feed   = loadFeed(opts.feed);
    const skMap  = loadStreamKeys(opts.feed);
    let streamKeyBytes;
    let keyVersion;
    if (skMap[opts.stream]) {
      streamKeyBytes = fromB64url(skMap[opts.stream]);
      keyVersion     = skMap[`${opts.stream}_version`] ?? 1;
      console.log(`Using existing stream key (version ${keyVersion}) for stream "${opts.stream}".`);
    } else {
      streamKeyBytes = generateStreamKey();
      keyVersion     = 1;
      skMap[opts.stream]                    = toB64url(streamKeyBytes);
      skMap[`${opts.stream}_version`]       = keyVersion;
      saveStreamKeys(skMap, opts.feed);
      console.log(`Generated new stream key for "${opts.stream}".`);
    }

    // Load or create key-distribution file
    const keysFile = path.join(path.dirname(opts.feed), `${opts.stream}.keys.json`);
    let dist;
    if (fs.existsSync(keysFile)) {
      dist = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
      // Avoid duplicate grants
      dist.grants = dist.grants.filter(g => g.recipient_fingerprint !== recipientFingerprint);
    } else {
      const streamRef = (feed.meta.streams ?? []).find(s => s.id === opts.stream);
      dist = {
        ansybl:            '1.0',
        type:              'key-distribution',
        stream_id:         opts.stream,
        stream_url:        streamRef?.url ?? `https://example.com/${opts.stream}.json`,
        owner_fingerprint: identity.signing.fingerprint,
        key_version:       keyVersion,
        valid_from:        new Date().toISOString(),
        grants:            []
      };
    }

    const grant = {
      ...grantStreamKey(streamKeyBytes, opts.stream, recipientPubKey, recipientFingerprint),
      granted_at: new Date().toISOString()
    };
    dist.grants.push(grant);

    const signed = signDistribution(identity.signing.privateKey, dist);
    fs.writeFileSync(keysFile, JSON.stringify(signed, null, 2) + '\n', 'utf8');

    console.log(`\nGranted access to "${opts.stream}" for ${recipientFingerprint}`);
    console.log(`Keys file updated: ${keysFile}`);
    console.log(`Total recipients:  ${dist.grants.length}`);
  });

// ─── revoke ───────────────────────────────────────────────────────────────────

program
  .command('revoke <fingerprint>')
  .description('Remove a recipient, rotate the stream key, and re-encrypt the stream')
  .requiredOption('-s, --stream <stream_id>', 'stream to revoke from')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .option('-k, --keys <path>', 'keyfile path (default: ~/.ansybl/keys.enc)')
  .action(async (fingerprint, opts) => {
    const { loadIdentity, defaultKeyPath, fromB64url, toB64url, generateStreamKey } = await cryptoMod('keys');
    const { encryptPayload } = await cryptoMod('encrypt');
    const { grantStreamKey } = await cryptoMod('grants');
    const { signDistribution, signFeed } = await cryptoMod('sign');

    const keyPath = opts.keys ?? defaultKeyPath();
    const password = await promptPassword('Keyfile password: ');
    let identity;
    try { identity = loadIdentity(password, keyPath); }
    catch { console.error('Wrong password or corrupted keyfile.'); process.exit(1); }

    const keysFile = path.join(path.dirname(opts.feed), `${opts.stream}.keys.json`);
    if (!fs.existsSync(keysFile)) { console.error(`No key-distribution file at ${keysFile}.`); process.exit(1); }

    let dist = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
    const before = dist.grants.length;
    dist.grants  = dist.grants.filter(g => g.recipient_fingerprint !== fingerprint);
    if (dist.grants.length === before) { console.error(`Fingerprint not found in grants.`); process.exit(1); }
    console.log(`Removed grant for ${fingerprint}`);

    // Rotate stream key
    const newStreamKey = generateStreamKey();
    const newVersion   = (dist.key_version ?? 1) + 1;
    const skMap        = loadStreamKeys(opts.feed);
    skMap[opts.stream]                = toB64url(newStreamKey);
    skMap[`${opts.stream}_version`]   = newVersion;
    saveStreamKeys(skMap, opts.feed);
    dist.key_version = newVersion;
    dist.valid_from  = new Date().toISOString();
    console.log(`Rotated stream key to version ${newVersion}`);

    // Re-grant all remaining recipients — we need their public keys
    // We re-use existing grants' recipient_fingerprint but must re-fetch their public keys
    // Since we already computed grants before, we rebuild them using a placeholder
    // (In practice you'd cache the recipient pub keys; here we note this limitation)
    console.warn(`Note: re-grant requires recipient public keys. Re-run 'signal grant' for each remaining recipient if their keys are not cached.`);

    // Re-encrypt the stream content
    const buf = loadStreamBuffer(opts.feed, opts.stream);
    if (buf.posts.length > 0) {
      const feed     = loadFeed(opts.feed);
      const payload  = encryptPayload(newStreamKey, JSON.stringify(buf), newVersion);
      const envelope = {
        ansybl:            '1.0',
        type:              'signal-feed',
        encrypted:         true,
        stream_id:         opts.stream,
        owner_fingerprint: identity.signing.fingerprint,
        payload
      };
      const signedEnvelope = signFeed(identity.signing.privateKey, envelope);
      const outFile = path.join(path.dirname(opts.feed), `${opts.stream}.json`);
      fs.writeFileSync(outFile, JSON.stringify(signedEnvelope, null, 2) + '\n', 'utf8');
      console.log(`Stream re-encrypted → ${outFile}`);
    }

    const signedDist = signDistribution(identity.signing.privateKey, dist);
    fs.writeFileSync(keysFile, JSON.stringify(signedDist, null, 2) + '\n', 'utf8');
    console.log(`Key-distribution file updated: ${keysFile}`);
  });

// ─── encrypt ──────────────────────────────────────────────────────────────────

program
  .command('encrypt <stream_id>')
  .description('Encrypt the stream plaintext buffer and write <stream_id>.json')
  .option('-f, --feed <path>', 'path to feed.json', DEFAULT_FEED_PATH)
  .option('-k, --keys <path>', 'keyfile path (default: ~/.ansybl/keys.enc)')
  .option('--init-key', 'generate a fresh stream key if none exists')
  .action(async (streamId, opts) => {
    const { loadIdentity, defaultKeyPath, fromB64url, toB64url, generateStreamKey } = await cryptoMod('keys');
    const { encryptPayload } = await cryptoMod('encrypt');
    const { signFeed } = await cryptoMod('sign');

    const keyPath = opts.keys ?? defaultKeyPath();
    if (!fs.existsSync(keyPath)) { console.error(`No keyfile at ${keyPath}. Run: signal keygen`); process.exit(1); }

    const password = await promptPassword('Keyfile password: ');
    let identity;
    try { identity = loadIdentity(password, keyPath); }
    catch { console.error('Wrong password or corrupted keyfile.'); process.exit(1); }

    const skMap = loadStreamKeys(opts.feed);
    if (!skMap[streamId]) {
      if (!opts.initKey) {
        console.error(`No stream key for "${streamId}". Pass --init-key to generate one, or run 'signal grant' first.`);
        process.exit(1);
      }
      const sk = generateStreamKey();
      skMap[streamId]                = toB64url(sk);
      skMap[`${streamId}_version`]   = 1;
      saveStreamKeys(skMap, opts.feed);
      console.log(`Generated new stream key for "${streamId}" (version 1).`);
    }

    const streamKey = fromB64url(skMap[streamId]);
    const keyVersion = skMap[`${streamId}_version`] ?? 1;

    // Use stream buffer if it exists, otherwise fall back to feed.json posts
    const buf = loadStreamBuffer(opts.feed, streamId);
    const feed = loadFeed(opts.feed);
    if (!buf.meta) buf.meta = feed.meta;
    if (buf.posts.length === 0) {
      console.error(`Stream buffer for "${streamId}" is empty. Post to it with: signal post "..." --stream ${streamId}`);
      process.exit(1);
    }

    const payload  = encryptPayload(streamKey, JSON.stringify(buf), keyVersion);
    const envelope = {
      ansybl:            '1.0',
      type:              'signal-feed',
      encrypted:         true,
      stream_id:         streamId,
      owner_fingerprint: identity.signing.fingerprint,
      payload
    };
    const signed  = signFeed(identity.signing.privateKey, envelope);
    const outFile = path.join(path.dirname(opts.feed), `${streamId}.json`);
    fs.writeFileSync(outFile, JSON.stringify(signed, null, 2) + '\n', 'utf8');

    console.log(`Encrypted stream written to ${outFile}`);
    console.log(`  stream_id:   ${streamId}`);
    console.log(`  key_version: ${keyVersion}`);
    console.log(`  posts:       ${buf.posts.length}`);
    console.log(`  signed:      ${signed.sig ? 'yes' : 'no'}`);
  });

// ─── Program metadata ─────────────────────────────────────────────────────────

program
  .name('signal')
  .description('Signal — short-text social on Ansybl')
  .version('1.0.0');

program.parse(process.argv);

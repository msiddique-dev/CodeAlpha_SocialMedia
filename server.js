const express = require('express');
const path = require('node:path');
const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const db = require('./db');

const app = express();
const port = 3001;
const host = '127.0.0.1';
const deriveKey = promisify(scrypt);
const sessionCookie = 'codealpha_social';
const sessionDuration = 7 * 24 * 60 * 60 * 1000;
const cookieOptions = { httpOnly: true, sameSite: 'strict', path: '/api' };
const usernamePattern = /^[a-zA-Z0-9_]{3,24}$/;
const findUser = db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?');
const findPost = db.prepare('SELECT id FROM posts WHERE id = ?');
const fallbackHash = randomBytes(16).toString('hex') + ':' + randomBytes(64).toString('hex');

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  next();
});

app.use('/assets', express.static(path.join(__dirname, 'node_modules', 'bootstrap', 'dist', 'css')));
app.use(express.static(path.join(__dirname, 'public')));

const api = express.Router();
app.use('/api', api);
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (['POST', 'DELETE'].includes(req.method) && !req.is('application/json')) {
    return res.status(415).json({ error: 'Send requests as JSON.' });
  }
  next();
});
api.use(express.json({ limit: '12kb' }));

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

const findSession = db.prepare(`
  SELECT users.id, users.username FROM sessions
  JOIN users ON users.id = sessions.user_id
  WHERE sessions.token_hash = ? AND sessions.expires_at > ?
`);
api.use((req, res, next) => {
  const cookie = req.headers.cookie?.match(/(?:^|;\s*)codealpha_social=([a-f0-9]{64})(?:;|$)/);
  if (cookie) {
    req.sessionHash = hashToken(cookie[1]);
    req.user = findSession.get(req.sessionHash, Date.now());
  }
  next();
});

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Log in to continue.' });
  next();
}

function startSession(req, res, user) {
  if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionHash);
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  const token = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hashToken(token), user.id, Date.now() + sessionDuration);
  res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionDuration });
}

function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

api.get('/session', (req, res) => res.json({ user: req.user ?? null }));

api.post('/register', async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || !usernamePattern.test(username)) {
    return res.status(400).json({ error: 'Use 3–24 letters, numbers, or underscores for your username.' });
  }
  if (!validPassword(password)) {
    return res.status(400).json({ error: 'Use a password between 8 and 128 characters.' });
  }
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64);
  const result = db.prepare(`
    INSERT INTO users (username, password_hash) VALUES (?, ?)
    ON CONFLICT(username) DO NOTHING
  `).run(username, salt + ':' + key.toString('hex'));
  if (!result.changes) return res.status(409).json({ error: 'That username is already taken.' });
  const user = { id: result.lastInsertRowid, username };
  startSession(req, res, user);
  res.status(201).json({ user });
});

api.post('/login', async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || !usernamePattern.test(username) || !validPassword(password)) {
    return res.status(401).json({ error: 'Incorrect username or password.' });
  }
  const account = findUser.get(username);
  const [salt, hash] = (account?.password_hash ?? fallbackHash).split(':');
  const key = await deriveKey(password, salt, 64);
  if (!timingSafeEqual(Buffer.from(hash, 'hex'), key) || !account) {
    return res.status(401).json({ error: 'Incorrect username or password.' });
  }
  const user = { id: account.id, username: account.username };
  startSession(req, res, user);
  res.json({ user });
});

api.post('/logout', (req, res) => {
  if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionHash);
  res.clearCookie(sessionCookie, cookieOptions).status(204).end();
});

api.use(requireUser);

const postColumns = `
  posts.id, posts.body, posts.created_at, users.username,
  (SELECT COUNT(*) FROM likes WHERE post_id = posts.id) AS like_count,
  EXISTS (SELECT 1 FROM likes WHERE post_id = posts.id AND user_id = ?) AS liked,
  (SELECT COUNT(*) FROM comments WHERE post_id = posts.id) AS comment_count
`;
const feed = db.prepare(`
  SELECT ${postColumns} FROM posts JOIN users ON users.id = posts.user_id ORDER BY posts.id DESC
`);
const profilePosts = db.prepare(`
  SELECT ${postColumns} FROM posts JOIN users ON users.id = posts.user_id
  WHERE posts.user_id = ? ORDER BY posts.id DESC
`);
const profile = db.prepare(`
  SELECT users.id, users.username, users.created_at,
    (SELECT COUNT(*) FROM followers WHERE followed_id = users.id) AS follower_count,
    (SELECT COUNT(*) FROM followers WHERE follower_id = users.id) AS following_count,
    EXISTS (SELECT 1 FROM followers WHERE followed_id = users.id AND follower_id = ?) AS followed
  FROM users WHERE users.username = ?
`);
const people = db.prepare('SELECT username FROM users WHERE id <> ? ORDER BY username');
const postComments = db.prepare(`
  SELECT comments.id, comments.body, comments.created_at, users.username
  FROM comments JOIN users ON users.id = comments.user_id
  WHERE post_id = ? ORDER BY comments.id
`);

api.get('/feed', (req, res) => {
  res.json({ posts: feed.all(req.user.id), people: people.all(req.user.id) });
});
api.get('/users/:username', (req, res) => {
  const user = profile.get(req.user.id, req.params.username);
  if (!user) return res.status(404).json({ error: 'Profile not found.' });
  res.json({ profile: user, posts: profilePosts.all(req.user.id, user.id) });
});

function validateText(value, limit) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length && trimmed.length <= limit && !trimmed.includes('\0') ? trimmed : null;
}

api.post('/posts', (req, res) => {
  const body = validateText(req.body?.body, 1000);
  if (!body) return res.status(400).json({ error: 'Enter a post between 1 and 1,000 characters.' });
  const { lastInsertRowid } = db.prepare('INSERT INTO posts (user_id, body) VALUES (?, ?)').run(req.user.id, body);
  res.status(201).json({ id: lastInsertRowid });
});

api.param('postId', (req, res, next, value) => {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || !findPost.get(id)) {
    return res.status(404).json({ error: 'Post not found.' });
  }
  req.postId = id;
  next();
});

api.get('/posts/:postId/comments', (req, res) => {
  res.json({ comments: postComments.all(req.postId) });
});
api.post('/posts/:postId/comments', (req, res) => {
  const body = validateText(req.body?.body, 400);
  if (!body) return res.status(400).json({ error: 'Enter a comment between 1 and 400 characters.' });
  db.prepare('INSERT INTO comments (post_id, user_id, body) VALUES (?, ?, ?)').run(req.postId, req.user.id, body);
  res.status(201).json({ comments: postComments.all(req.postId) });
});

const addLike = db.prepare('INSERT INTO likes VALUES (?, ?) ON CONFLICT DO NOTHING');
const removeLike = db.prepare('DELETE FROM likes WHERE post_id = ? AND user_id = ?');
const countLikes = db.prepare('SELECT COUNT(*) AS like_count FROM likes WHERE post_id = ?');
api.route('/posts/:postId/like').post(updateLike).delete(updateLike);

function updateLike(req, res) {
  const liked = req.method === 'POST';
  (liked ? addLike : removeLike).run(req.postId, req.user.id);
  res.json({ liked, ...countLikes.get(req.postId) });
}

const addFollow = db.prepare('INSERT INTO followers VALUES (?, ?) ON CONFLICT DO NOTHING');
const removeFollow = db.prepare('DELETE FROM followers WHERE follower_id = ? AND followed_id = ?');
api.route('/users/:username/follow').post(updateFollow).delete(updateFollow);

function updateFollow(req, res) {
  const target = findUser.get(req.params.username);
  if (!target) return res.status(404).json({ error: 'Profile not found.' });
  if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot follow yourself.' });
  const followed = req.method === 'POST';
  (followed ? addFollow : removeFollow).run(req.user.id, target.id);
  res.json({ profile: profile.get(req.user.id, target.username) });
}

api.use((req, res) => res.status(404).json({ error: 'Page not found.' }));
app.use((error, req, res, next) => {
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
  console.error(error);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

app.listen(port, host, (error) => {
  if (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  console.log(`CodeAlpha Social is running at http://${host}:${port}`);
});

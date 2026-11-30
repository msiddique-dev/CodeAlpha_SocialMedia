const select = (selector) => document.querySelector(selector);
const auth = select('#auth');
const authForm = select('#auth-form');
const workspace = select('#workspace');
const composer = select('#composer');
const posts = select('#posts');
const profileCard = select('#profile-card');
const peopleCard = select('#people-card');
const notice = select('#notice');
const postTemplate = select('#post-template');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
let currentUser;
let viewVersion = 0;
let authMode = 'login';

function showError(message) {
  notice.textContent = message;
  notice.classList.add('alert-danger');
  notice.hidden = false;
}

function clearError() {
  notice.hidden = true;
}

async function api(path, method = 'GET', body = {}) {
  const options = method === 'GET' ? {} : {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
  const response = await fetch('/api' + path, options);
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && currentUser) setUser(null);
    throw new Error(data.error);
  }
  return data;
}

async function run(button, action) {
  clearError();
  button.disabled = true;
  try {
    await action();
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function profileHref(username) {
  return '#profile/' + encodeURIComponent(username);
}

function authorLink(username) {
  const link = element('a', 'author', '@' + username);
  link.href = profileHref(username);
  return link;
}

function avatar(username, size = '') {
  const item = element('span', 'avatar ' + size, username[0].toUpperCase());
  item.setAttribute('aria-hidden', 'true');
  return item;
}

function setTime(time, timestamp) {
  time.dateTime = timestamp;
  time.textContent = dateFormat.format(new Date(timestamp));
}

function setAuthMode(mode) {
  authMode = mode;
  const register = mode === 'register';
  const label = register ? 'Sign up' : 'Log in';
  select('#show-login').setAttribute('aria-pressed', String(!register));
  select('#show-register').setAttribute('aria-pressed', String(register));
  select('#auth-heading').textContent = label;
  select('#auth-submit').textContent = label;
  select('#password').autocomplete = register ? 'new-password' : 'current-password';
  select('#username-help').hidden = !register;
  select('#password-help').hidden = !register;
  clearError();
}

function setUser(user) {
  currentUser = user;
  viewVersion += 1;
  auth.hidden = Boolean(user);
  select('#navigation').hidden = !user;
  workspace.hidden = !user;
  if (user) {
    select('#my-profile').href = profileHref(user.username);
    renderView();
  } else {
    setAuthMode('login');
    composer.reset();
    posts.replaceChildren();
    profileCard.replaceChildren();
    select('#people').replaceChildren();
  }
}

function renderProfile(user) {
  const details = element('div', 'profile-details');
  const identity = element('div');
  const name = element('h1', 'h3 profile-name mb-1', '@' + user.username);
  const joined = element('div', 'field-help', 'Joined ');
  const date = element('time');
  date.dateTime = user.created_at;
  date.textContent = new Date(user.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long' });
  joined.append(date);
  identity.append(name, joined);
  details.append(avatar(user.username, 'avatar-large'), identity);

  const counts = element('div', 'profile-counts mt-3');
  const followers = element('span');
  const updateFollowers = (count) => {
    const label = count === 1 ? ' follower' : ' followers';
    followers.replaceChildren(element('strong', '', count), label);
  };
  updateFollowers(user.follower_count);
  const following = element('span');
  following.append(element('strong', '', user.following_count), ' following');
  counts.append(followers, ' ', following);

  if (user.id !== currentUser.id) {
    const follow = element('button', 'btn ms-sm-auto');
    follow.type = 'button';
    const updateButton = (followed) => {
      follow.classList.toggle('btn-primary', !followed);
      follow.classList.toggle('btn-outline-secondary', Boolean(followed));
      follow.textContent = followed ? 'Unfollow' : 'Follow';
    };
    updateButton(user.followed);
    follow.addEventListener('click', () => run(follow, async () => {
      const url = '/users/' + encodeURIComponent(user.username) + '/follow';
      const { profile } = await api(url, user.followed ? 'DELETE' : 'POST');
      user = profile;
      updateFollowers(user.follower_count);
      updateButton(user.followed);
    }));
    details.append(follow);
  }

  profileCard.replaceChildren(details, counts);
}

function renderPeople(people) {
  const entries = people.map(({ username }) => {
    const item = element('li', 'person');
    item.append(avatar(username, 'avatar-sm'), authorLink(username));
    return item;
  });
  if (!entries.length) entries.push(element('li', 'empty', 'Other accounts will appear here.'));
  select('#people').replaceChildren(...entries);
}

function renderComments(list, comments) {
  const entries = comments.map((comment) => {
    const row = element('article', 'comment-row');
    const time = element('time', 'ms-2');
    setTime(time, comment.created_at);
    row.append(authorLink(comment.username), time, element('p', 'comment-body', comment.body));
    return row;
  });
  if (!entries.length) entries.push(element('p', 'empty mb-0', 'No comments yet.'));
  list.replaceChildren(...entries);
}

function renderPost(post) {
  const card = postTemplate.content.firstElementChild.cloneNode(true);
  card.querySelector('.avatar').replaceWith(avatar(post.username));
  card.querySelector('.author').replaceWith(authorLink(post.username));
  setTime(card.querySelector('time'), post.created_at);
  card.querySelector('.post-body').textContent = post.body;

  const like = card.querySelector('.like');
  const updateLike = (liked, count) => {
    post.liked = liked;
    like.setAttribute('aria-pressed', String(Boolean(liked)));
    like.textContent = (liked ? 'Unlike' : 'Like') + ' · ' + count;
  };
  updateLike(post.liked, post.like_count);
  like.addEventListener('click', () => run(like, async () => {
    const data = await api('/posts/' + post.id + '/like', post.liked ? 'DELETE' : 'POST');
    updateLike(data.liked, data.like_count);
  }));

  const toggle = card.querySelector('.show-comments');
  const section = card.querySelector('.comments');
  const list = card.querySelector('.comment-list');
  const form = card.querySelector('.comment-form');
  const input = form.elements.body;
  const commentPath = '/posts/' + post.id + '/comments';
  section.id = 'comments-' + post.id;
  toggle.setAttribute('aria-controls', section.id);
  input.id = 'comment-' + post.id;
  form.querySelector('label').htmlFor = input.id;
  const updateComments = (comments) => {
    renderComments(list, comments);
    toggle.textContent = 'Comments · ' + comments.length;
  };
  toggle.textContent = 'Comments · ' + post.comment_count;
  toggle.addEventListener('click', () => run(toggle, async () => {
    if (section.hidden) {
      const { comments } = await api(commentPath);
      updateComments(comments);
    }
    section.hidden = !section.hidden;
    toggle.setAttribute('aria-expanded', String(!section.hidden));
  }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(event.submitter, async () => {
      const { comments } = await api(commentPath, 'POST', { body: input.value });
      updateComments(comments);
      form.reset();
    });
  });
  return card;
}

async function renderView() {
  if (!currentUser) return;
  const version = ++viewVersion;
  clearError();
  const profileMatch = location.hash.match(/^#profile\/([a-zA-Z0-9_]{3,24})$/);
  const activeProfile = profileMatch?.[1];
  const isMyProfile = activeProfile?.toLowerCase() === currentUser.username.toLowerCase();
  select('#feed-link').setAttribute('aria-current', activeProfile ? 'false' : 'page');
  select('#my-profile').setAttribute('aria-current', isMyProfile ? 'page' : 'false');
  select('#page-title').textContent = activeProfile ? 'Posts' : 'Feed';
  profileCard.hidden = true;
  peopleCard.hidden = true;
  composer.hidden = Boolean(activeProfile);
  posts.replaceChildren(element('p', 'empty mb-0', 'Loading posts…'));

  try {
    const data = await api(activeProfile ? '/users/' + encodeURIComponent(activeProfile) : '/feed');
    if (version !== viewVersion) return;
    if (activeProfile) {
      renderProfile(data.profile);
      profileCard.hidden = false;
    } else {
      renderPeople(data.people);
      peopleCard.hidden = false;
    }
    const cards = data.posts.map(renderPost);
    if (!cards.length) cards.push(element('p', 'surface empty p-3 mb-0', activeProfile ? 'No posts yet.' : 'No posts yet. Share the first one.'));
    posts.replaceChildren(...cards);
  } catch (error) {
    if (version !== viewVersion) return;
    posts.replaceChildren();
    showError(error.message);
  }
}

select('#show-login').addEventListener('click', () => setAuthMode('login'));
select('#show-register').addEventListener('click', () => setAuthMode('register'));
authForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(event.submitter, async () => {
    const credentials = Object.fromEntries(new FormData(authForm));
    const { user } = await api('/' + authMode, 'POST', credentials);
    authForm.reset();
    setUser(user);
  });
});

select('#logout').addEventListener('click', (event) => run(event.currentTarget, async () => {
  await api('/logout', 'POST');
  setUser(null);
  history.replaceState(null, '', '#feed');
}));

composer.addEventListener('submit', (event) => {
  event.preventDefault();
  run(event.submitter, async () => {
    await api('/posts', 'POST', { body: composer.elements.body.value });
    composer.reset();
    await renderView();
  });
});

window.addEventListener('hashchange', renderView);
api('/session').then(({ user }) => setUser(user)).catch((error) => {
  setUser(null);
  showError(error.message);
});

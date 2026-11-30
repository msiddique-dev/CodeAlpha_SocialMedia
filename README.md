# CodeAlpha Social

A small social media app for the CodeAlpha internship. It uses HTML, CSS, JavaScript, Bootstrap, Express, and SQLite.

## Run locally

Requires Node.js 24 or newer.

```sh
npm ci
npm start
```

Open [CodeAlpha Social](http://127.0.0.1:3001). Sign up to create an account and publish a post. To try comments, likes, and follows from a second account, sign up in a private browser window and use the feed or the People list.

The app creates its SQLite database at `data/social.sqlite` on first launch. Accounts, posts, comments, likes, and follows persist across restarts. Passwords are hashed with scrypt.

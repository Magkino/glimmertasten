# Contributing

Bug reports and pull requests are welcome.

1. For anything larger than a small fix, open an issue first so we can agree on the approach.
2. Create a branch from `main`.
3. Keep the change focused and add a test for new behaviour in `test/`.
4. Run `npm run lint && npm test`.
5. Open a pull request and describe how you checked the change in a browser.

## Guidelines

- Plain HTML, CSS and JavaScript, no build step. The app must keep working when `index.html` is opened from disk.
  Recognising recordings is the one exception: browsers do not allow its worker there.
- Scripts are classic scripts, not ES modules, because browsers block modules on `file://`.
- Do not add music or audio you do not have the right to redistribute.

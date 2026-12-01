// Mirrors a .htaccess rule on the production host meant to 403 dotfiles and
// sensitive extensions (.env, .git, backups, etc.) that turned out to have
// no effect there (confirmed live: GET /.env returned the SPA shell, not
// Forbidden -- the catch-all route in server/index.js just happened to be
// what actually answered it). Pulled into its own pure function so the real
// check can be unit-tested directly, without booting the whole app in
// production mode just to exercise two regexes.
const SENSITIVE_EXT = /\.(sql|zip|tar|gz|bak|config|env|log|pem|key)$/i;
const DOTFILE = /(^|\/)\.(?!well-known)/;

export function isSensitivePath(path) {
  return DOTFILE.test(path) || SENSITIVE_EXT.test(path);
}

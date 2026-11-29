// Declares the heart this front belongs to.
//
// One install serves several hearts and the API NEVER guesses which wallet a
// request talks to: the heart travels with the request (query `heart` or
// header `X-Heart-Id`). A single-heart surface (this SPA) therefore names
// its heart once, here, and every API call carries it.
//
// Loaded as a separate file on purpose: the Content-Security-Policy of this
// site allows scripts from 'self' only, so an inline <script> would never
// run.

(function () {
  const HEART = 'asisjud';

  // The wallet panel reads this override (the same contract the single-heart
  // panels already use, see js/inline/ley-datos/app-4.js): the wallet it
  // shows and the wallet the top-up credits must be the SAME one.
  window.WALLET_HEART = HEART;

  const apiBase = (typeof window.__API_BASE__ === 'string' ? window.__API_BASE__ : '').replace(/\/+$/, '');
  const nativeFetch = window.fetch.bind(window);

  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : ((input && input.url) || '');

      // Only the API origin: a redirect to the payment gateway keeps its own
      // request untouched.
      const isApi = apiBase === '' ? url.startsWith('/') : url.startsWith(apiBase + '/');

      if (!isApi) {
        return nativeFetch(input, init);
      }

      const headers = new Headers((init && init.headers) || (input && input.headers) || {});

      if (!headers.has('X-Heart-Id')) {
        headers.set('X-Heart-Id', HEART);
      }

      return nativeFetch(input, Object.assign({}, init || {}, { headers }));
    } catch (error) {
      return nativeFetch(input, init);
    }
  };
})();

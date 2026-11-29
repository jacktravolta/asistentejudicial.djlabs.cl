// Declares the heart this front belongs to.
//
// The API never guesses which wallet an order credits: the top-up order must
// NAME its heart, and the wallet panel must show that SAME wallet. A
// single-heart surface (this SPA) declares it here, the same way the
// single-heart panels declare theirs (see js/inline/ley-datos/app-4.js).
//
// Loaded as a separate file on purpose: the Content-Security-Policy of this
// site allows scripts from 'self' only, so an inline <script> would never
// run.

window.WALLET_HEART = 'asisjud';

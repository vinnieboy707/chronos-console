// Static-only Worker for the Chronos one-page site.
// Every request is answered from the uploaded assets; there is no server logic.
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};

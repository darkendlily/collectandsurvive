/* ==========================================================================
   SITE SETTINGS — the only file most owners ever need to edit.
   Edit in any text editor, save, and upload it to replace the old copy.
   ========================================================================== */
window.CS_CONFIG = {
  /* Your Discogs username. The shop pulls live listings for this seller. */
  discogsUser: "CollectSurvive",

  /* How long (minutes) live Discogs data is cached before refreshing again.
     60 = live-updates automatically every hour. */
  cacheMinutes: 60,

  /* Set to false to switch off live Discogs updates and only use the saved
     catalogue in data/products.js. */
  liveUpdates: true,

  /* Hourly Discogs sync endpoint that fetches live stock AND fresh record/CD
     cover images directly from Discogs listings while keeping your Discogs
     token private.
     - On GitHub Pages: set to "data/products.json" (auto-updated every hour
       by .github/workflows/sync-discogs.yml using your DISCOGS_TOKEN secret).
     - On PHP hosting: set to "api/discogs-sync.php" and paste your token in
       api/discogs-secret.php.
     - On Cloudflare Worker: paste your Worker URL here. */
  syncEndpoint: "data/products.json",

  /* OPTIONAL: hand-pick the "Most wanted in the racks" records on the
     homepage. Paste Discogs listing numbers — the number at the end of a
     listing link, e.g. https://www.discogs.com/sell/item/4466522078 -> 4466522078.
     Leave the list empty to rank automatically by Discogs wantlist demand. */
  featuredListingIds: [],

  /* OPENING HOURS — shown on the Visit page and homepage.
     Fill these in to show a weekly timetable, e.g. "11am - 5pm" or "Closed".
     While they're left as "", the site tells visitors to check Google or call
     instead, so it never shows hours that might be wrong. */
  hours: {
    Monday: "",
    Tuesday: "",
    Wednesday: "",
    Thursday: "",
    Friday: "",
    Saturday: "",
    Sunday: ""
  },

  /* Shop phone number used for calls and SMS links. */
  smsNumber: "+447766666656",

  /* Email address that receives "Selling a collection?" notices directly. */
  collectionEmail: "collectsurvive@icloud.com",

  /* OPTIONAL: after clicking FormSubmit's one-time activation email sent to
     collectsurvive@icloud.com, FormSubmit gives you a private hash URL
     (e.g. "https://formsubmit.co/ajax/your-random-hash"). Paste it here if
     you prefer to hide the raw email in requests, or leave "" to send
     straight to collectionEmail above. */
  collectionEndpoint: ""
};

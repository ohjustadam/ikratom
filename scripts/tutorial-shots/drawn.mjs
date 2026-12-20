/**
 * Google's own screens, drawn. We can't photograph them without someone's real
 * account, and a real photo shows real addresses. So these copy the layout and
 * the exact words on the buttons, leave the small print as gray bars, and say
 * on the picture that they are a drawing. Checked against a member's photos of
 * the real screens, December 2026.
 *
 * Google shows our web address where these say iKratom: the pictures get posted
 * on sites that block posts with the address in them.
 */
const bars = (...widths) => `<div class="bars">${widths.map((w) => `<i style="width:${w}%"></i>`).join("")}</div>`;
const person = `<span class="face"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg></span>`;

const page = (dark, body) => `<!doctype html><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0}
  body{width:390px;font-family:"Segoe UI",Roboto,Arial,sans-serif;background:${dark ? "#131314" : "#fff"};color:${dark ? "#e3e3e3" : "#202124"}}
  #screen{width:390px;padding-bottom:30px}
  .bar{display:flex;align-items:center;gap:22px;background:#0b0b0c;color:#f1f1f1;padding:12px 18px;font-size:16px;line-height:1.25} .bar small{display:block;font-size:12.5px;color:#c4c7c5}
  .tag{margin:16px 22px 0;display:inline-block;border:1px dashed ${dark ? "#8e918f" : "#80868b"};border-radius:99px;padding:4px 12px;font-size:12.5px;color:${dark ? "#c4c7c5" : "#5f6368"}}
  .in{padding:20px 22px 0} h1{font-size:27px;font-weight:400;line-height:1.28} h2{font-size:19px;font-weight:400;margin-top:26px}
  .bars{margin-top:18px;display:grid;gap:10px} .bars i{display:block;height:9px;border-radius:5px;background:${dark ? "#3c4043" : "#dadce0"}}
  .row{display:flex;align-items:center;gap:14px;padding:15px 0;border-bottom:1px solid ${dark ? "#3c4043" : "#dadce0"};font-size:16px} .row small{display:block;color:${dark ? "#c4c7c5" : "#5f6368"};font-size:13.5px}
  .face{flex:none;width:36px;height:36px;border-radius:50%;background:${dark ? "#5f6368" : "#bdc1c6"};color:${dark ? "#e8eaed" : "#fff"};display:grid;place-items:center}
  .split{display:flex;justify-content:space-between;align-items:center;margin-top:34px} u{font-size:15px;color:${dark ? "#a8c7fa" : "#5f6368"}}
  .blue{background:#4285f4;color:#fff;font-weight:600;font-size:14px;padding:13px 16px;border-radius:3px}
  .note{margin-top:22px;border-radius:14px;background:#6b4200;color:#ffe0a8;padding:18px;display:flex;gap:14px;font-size:15.5px;line-height:1.35} .note .bars i{background:#93681f}
  .pills{display:flex;gap:14px;margin-top:30px} .pill{flex:1;border:1px solid #8e918f;border-radius:99px;text-align:center;padding:13px 0;font-size:15.5px;font-weight:600;color:#a8c7fa}
</style><div id="screen">${body}</div>`;

const bar = (title, sub) => `<div class="bar"><span style="font-size:20px">✕</span><div>${title}${sub ? `<small>${sub}</small>` : ""}</div></div>`;
const signIn = bar("Sign in - Google Accounts", "accounts.google.com");
const tag = `<span class="tag">A drawing of Google's screen</span>`;

export const DRAWN = {
  account: page(true, `${signIn}${tag}<div class="in"><h1>Choose an account</h1><p style="margin-top:8px;font-size:16px;color:#c4c7c5">to continue to <span style="color:#a8c7fa">iKratom</span></p>
    <div style="margin-top:20px"><div class="row" id="mine">${person}<div>Your name<small>the Gmail address you want to send from</small></div></div>
    <div class="row" id="other">${person}<div>Use another account</div></div></div>${bars(96, 88, 60)}</div>`),

  warning: page(false, `${signIn}${tag}<div class="in">
    <svg width="64" height="56" viewBox="0 0 64 56"><path d="M32 0 64 56H0z" fill="#db4437"/><path d="M29 19h6v18h-6zM29 42h6v6h-6z" fill="#fff"/></svg>
    <h1 style="margin-top:22px">Google hasn't verified this app</h1>${bars(98, 92, 95, 70)}
    <div class="split"><u id="advanced">Advanced</u><span class="blue">BACK TO SAFETY</span></div></div>`),

  advanced: page(false, `${signIn}${tag}<div class="in"><h1>Google hasn't verified this app</h1>${bars(98, 92, 60)}
    <div class="split"><u>Hide Advanced</u><span class="blue">BACK TO SAFETY</span></div>${bars(97, 64)}
    <p style="margin-top:26px"><u id="go">Go to iKratom (unsafe)</u></p></div>`),

  allow: page(true, `${signIn}${tag}<div class="in"><h1>iKratom wants access to your Google Account</h1>
    <div class="row" style="border:0;padding-bottom:0">${person}<div>your address</div></div>
    <div class="note"><span style="font-size:22px;line-height:1">⚠</span><div style="flex:1">This app hasn't been verified by Google.${bars(100, 92, 96, 50)}</div></div>
    <h2>Make sure you trust iKratom</h2>${bars(97, 90, 72)}
    <div class="pills"><span class="pill">Cancel</span><span class="pill" id="continue">Continue</span></div></div>`),

  details: page(true, `${bar("App details")}${tag}<div class="in"><div class="row" style="border:0;font-size:20px;padding-top:0"><span class="face">i</span>iKratom</div>
    <p style="color:#c4c7c5;font-size:15px;margin:8px 0 14px">Has access to:</p>
    <div class="row" id="send" style="border:0;padding:8px 0"><span class="face" style="background:#3c4043">✉</span>Send email on your behalf</div>${bars(70, 52)}</div>`),

  notice: page(true, `${bar("Google Account")}${tag}<div class="in"><h1>iKratom was granted access to your Google account</h1>
    <p style="margin-top:12px;color:#c4c7c5">your address</p>${bars(92, 70)}
    <h2>Do you recognize this activity?</h2>
    <div style="margin-top:18px;display:grid;gap:12px;justify-items:start"><span class="pill" id="yes" style="padding:13px 26px">✓ &nbsp;Yes, it was me</span><span class="pill" style="padding:13px 26px;color:#f2b8b5">✕ &nbsp;No, secure account</span></div></div>`),
};

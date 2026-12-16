// backend/src/utils/appBaseUrl.js
import { logToFile } from "./logger.js";

// Links in emails (password resets, sign-up credentials, the new-admin
// welcome) must point at this app's own address, so it comes from the
// APP_BASE_URL setting. It used to be taken from the request's Referer/Origin
// header, which whoever sends the request controls: anyone could have a
// genuine reset email from this app's account carry a link to their own
// site, together with the reset token.
//
// Returns the URL without a trailing slash, e.g. "https://example.org" or
// "https://example.org/test/dist", or null (logged) when it's missing or not
// an http(s) URL -- callers then refuse to send rather than guess.
const HTTP_URL = /^https?:\/\/\S+$/i;

export function getAppBaseUrl() {
  const value = (process.env.APP_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!HTTP_URL.test(value)) {
    logToFile("ERROR", "APP_BASE_URL is missing or not an http(s) URL; email links can't be built", {
      APP_BASE_URL: process.env.APP_BASE_URL,
    });
    return null;
  }
  return value;
}

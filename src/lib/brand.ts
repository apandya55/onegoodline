/** The name lives here and in public/manifest.json. */
export const APP_NAME = "One Good Line";
export const TAGLINE = "Read one good essay a day and keep a line from it";
/** The public address. Render sets its own variable, so a site there needs no setting for it. */
export const publicUrl = () => process.env.BETTER_AUTH_URL || process.env.RENDER_EXTERNAL_URL || undefined;
export const siteUrl = () => publicUrl() ?? "http://localhost:3000";

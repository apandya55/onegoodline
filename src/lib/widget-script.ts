/**
 * The widget, as a script for the free Scriptable app: iPhone web apps can't offer widgets of their own.
 * It covers the Lock Screen (rectangular, circular, inline) and the Home Screen (small, medium, large).
 */
export function widgetScript(site: string, key: string): string {
  return `// One Good Line widget. Paste into a new script in Scriptable, then add a Scriptable widget and choose it.
// The key below shows your streak and today's essay to anyone who has it. Make a new one in One Good Line if it gets out.
const SITE = ${JSON.stringify(site)};
const KEY = ${JSON.stringify(key)};
${BODY}`;
}

const BODY = String.raw`
const files = FileManager.local();
const saved = files.joinPath(files.cacheDirectory(), "onegoodline-widget.json");

let failed = false;

async function load() {
  const request = new Request(SITE + "/api/widget");
  request.headers = { Authorization: "Bearer " + KEY };
  request.timeoutInterval = 15;
  try {
    const data = await request.loadJSON();
    if (request.response.statusCode === 401) {
      if (files.fileExists(saved)) files.remove(saved);
      return { message: data.error };
    }
    if (request.response.statusCode !== 200) throw new Error(data.error);
    files.writeString(saved, JSON.stringify(data));
    return data;
  } catch (e) {
    failed = true;
    try {
      return files.fileExists(saved) ? carry(JSON.parse(files.readString(saved))) : null;
    } catch (e) {
      return null;
    }
  }
}

// What an answer from an earlier day still says about today. Days end at 3 in the morning.
function carry(data) {
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < 3 ? 1 : 0));
  const [y, m, d] = data.day.split("-").map(Number);
  const gone = Math.round((today - Date.UTC(y, m - 1, d)) / 86400000);
  if (gone < 1) return data;
  const missed = data.done ? gone - 1 : gone;
  const week = data.week.concat(Array(Math.min(gone, 7)).fill({ state: "missed", line: null })).slice(-7);
  return Object.assign({}, data, { done: false, line: null, run: missed > data.rest ? 0 : data.run, week });
}

function draw(ctx, line, at, color, width, x, y, w, h) {
  const path = new Path();
  path.move(new Point(x - 2, y + at * h));
  path.addLine(new Point(x, y + at * h));
  for (const c of line) path.addCurve(new Point(x + c[4] * w, y + c[5] * h), new Point(x + c[0] * w, y + c[1] * h), new Point(x + c[2] * w, y + c[3] * h));
  path.addLine(new Point(x + w + 2, y + at * h));
  ctx.addPath(path);
  ctx.setStrokeColor(new Color(color));
  ctx.setLineWidth(width);
  ctx.strokePath();
}

function canvas(w, h) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  return ctx;
}

const FLAT = [[0.33, 0.5, 0.66, 0.5, 1, 0.5]];

function weekLine(week, w, h) {
  const ctx = canvas(w, h);
  const step = w / week.length;
  week.forEach((day, i) => {
    const line = day.line || (day.state === "rest" ? FLAT : null);
    if (line) draw(ctx, line, 0.5, "#ffffff", 3, i * step, 0, step, h);
  });
  return ctx.getImage();
}

function days(n) {
  return n === 1 ? "1 day" : n + " days";
}

function build(data, family) {
  const widget = new ListWidget();
  widget.refreshAfterDate = new Date(Date.now() + (failed ? 5 : 30) * 60 * 1000); // The first try may only have woken the server.
  widget.url = (data && data.url) || SITE;
  if (!data || data.message) {
    const text = widget.addText(data ? data.message : "Open One Good Line to connect this widget");
    text.font = Font.systemFont(13);
    return widget;
  }
  const what = data.done ? "Today is done" : data.essay ? data.essay.title : "Pick an essay";

  if (family === "accessoryInline") {
    widget.addText(data.done ? days(data.run) + " in a row" : days(data.run) + ", today is open");
    return widget;
  }
  if (family === "accessoryCircular") {
    widget.addAccessoryWidgetBackground = true;
    const count = widget.addText(String(data.run));
    count.font = Font.boldSystemFont(24);
    count.centerAlignText();
    const note = widget.addText(data.done ? "done" : "open");
    note.font = Font.systemFont(11);
    note.centerAlignText();
    return widget;
  }
  if (family === "accessoryRectangular") {
    const top = widget.addText(days(data.run) + " in a row");
    top.font = Font.semiboldSystemFont(14);
    const next = widget.addText(what);
    next.font = Font.systemFont(12);
    next.lineLimit = 1;
    widget.addSpacer(3);
    const image = widget.addImage(weekLine(data.week, 157, 26));
    image.imageSize = new Size(157, 26);
    return widget;
  }

  const wide = family !== "small";
  const size = { small: [158, 158], medium: [338, 158], large: [338, 354] }[family] || [338, 158];
  if (data.cover) {
    const ctx = canvas(size[0], size[1]);
    ctx.setFillColor(new Color(data.cover.ground));
    ctx.fillRect(new Rect(0, 0, size[0], size[1]));
    const band = size[1] * 0.56;
    for (const r of data.cover.rules) draw(ctx, r.line, r.at, data.cover.rule, 1, 0, size[1] - band, size[0], band);
    draw(ctx, data.cover.line, 0.5, data.cover.bright, 4, 0, size[1] - band, size[0], band);
    widget.backgroundImage = ctx.getImage();
  } else {
    widget.backgroundColor = new Color("#1c202c");
  }
  const ink = data.cover ? new Color(data.cover.on) : Color.white();
  const title = widget.addText(data.done && data.line && wide ? data.line : what);
  title.font = data.done && data.line && wide ? new Font("Georgia", 15) : new Font("Georgia-Bold", wide ? 20 : 16);
  title.textColor = ink;
  title.lineLimit = 2;
  title.minimumScaleFactor = 0.8;
  widget.addSpacer(4);
  const row = widget.addStack();
  const left = row.addText(data.done ? days(data.run) + " in a row" : data.essay ? (wide ? data.essay.by + ", " : "") + data.essay.minutes + " min" : "");
  left.font = Font.systemFont(13);
  left.textColor = ink;
  left.lineLimit = 1;
  if (!data.done && wide) {
    row.addSpacer();
    const right = row.addText(days(data.run) + " in a row");
    right.font = Font.semiboldSystemFont(13);
    right.textColor = ink;
  }
  widget.addSpacer();
  return widget;
}

const widget = build(await load(), config.widgetFamily || "medium");
if (config.runsInWidget || config.runsInAccessoryWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
`;

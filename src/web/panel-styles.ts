import { html } from "hono/html";

export const panelStyles = html`<style>
  :root {
    color-scheme: light dark;
    --canvas: #f6f5fb;
    --surface: #ffffff;
    --subtle: #f7f5fb;
    --line: #e6e1ef;
    --text: #251c36;
    --muted: #635a73;
    --primary: #6240b4;
    --primary-hover: #4d2d9a;
    --on-primary: #ffffff;
    --accent: #5835a7;
    --accent-bg: #eee7fb;
    --positive: #1f684c;
    --positive-bg: #e5f5ed;
    --attention: #865018;
    --attention-bg: #fbefdd;
    --urgent: #a23551;
    --urgent-bg: #fbe7ed;
    --focus: #794cdb;
    --shadow: 0 2px 4px #2d194708, 0 8px 24px #2d194706;
  }

  @media (prefers-color-scheme: dark) {
    :root {
      --canvas: #171321;
      --surface: #231c30;
      --subtle: #2a2239;
      --line: #3c334b;
      --text: #f4edf9;
      --muted: #c0b5cd;
      --primary: #c9b3ff;
      --primary-hover: #ddceff;
      --on-primary: #271746;
      --accent: #d1bfff;
      --accent-bg: #372752;
      --positive: #9edcbe;
      --positive-bg: #1d3d35;
      --attention: #f0c487;
      --attention-bg: #42311d;
      --urgent: #fab1c3;
      --urgent-bg: #472534;
      --focus: #c5a9ff;
      --shadow: none;
    }
  }

  *, *::before, *::after { box-sizing: border-box; }

  body {
    display: grid;
    grid-template-columns: 228px minmax(0, 1fr);
    align-items: start;
    min-height: 100vh;
    margin: 0;
    background: var(--canvas);
    color: var(--text);
    font: 15px/1.5 system-ui, "Segoe UI", sans-serif;
  }

  a, button, textarea, select, summary, [tabindex="0"] {
    -webkit-tap-highlight-color: transparent;
  }

  :focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 3px;
  }

  .skip-link {
    position: fixed;
    z-index: 2;
    top: 12px;
    left: 12px;
    padding: 10px 14px;
    transform: translateY(-150%);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
  }

  .skip-link:focus { transform: none; }

  .sidebar {
    position: sticky;
    top: 0;
    display: flex;
    flex-direction: column;
    min-height: 100vh;
    min-height: 100dvh;
    padding: 30px 18px 22px;
    border-right: 1px solid #413351;
    background: #231a35;
    color: #f8f3ff;
    --focus: #dac7ff;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 8px;
    font-size: 18px;
    letter-spacing: -0.025em;
  }

  .brand-mark {
    display: grid;
    width: 38px;
    height: 38px;
    place-items: center;
    border: 1px solid #e8dcff;
    border-radius: 11px;
    background: #dccaff;
    color: #35245a;
    font-size: 14px;
    font-weight: 800;
    letter-spacing: -0.07em;
  }

  .panel-nav {
    display: grid;
    gap: 5px;
    margin-top: 42px;
  }

  .panel-nav a {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    padding: 9px 11px;
    border: 1px solid transparent;
    border-radius: 9px;
    color: #d4c8e5;
    font-size: 14px;
    font-weight: 550;
    text-decoration: none;
  }

  .panel-nav a:hover,
  .panel-nav a:focus-visible,
  body:not(:has(:target)) .panel-nav a[href="#metrics"],
  body:has(#metrics:target) .panel-nav a[href="#metrics"],
  body:has(#queue:target) .panel-nav a[href="#queue"],
  body:has(#submissions:target) .panel-nav a[href="#submissions"],
  body:has(#nudges:target) .panel-nav a[href="#nudges"] {
    border-color: #514269;
    background: #382b4d;
    color: #fff;
  }

  .nav-icon {
    position: relative;
    flex: 0 0 15px;
    height: 15px;
    color: #c9acee;
  }

  .nav-chart {
    border-bottom: 1px solid;
    background:
      linear-gradient(currentColor, currentColor) 2px bottom / 2px 6px,
      linear-gradient(currentColor, currentColor) center bottom / 2px 12px,
      linear-gradient(currentColor, currentColor) 11px bottom / 2px 9px;
    background-repeat: no-repeat;
  }

  .nav-queue {
    border: 1px solid;
    border-radius: 3px;
    background: linear-gradient(currentColor, currentColor) center / 100% 1px no-repeat;
  }

  .nav-answers {
    border: 1px solid;
    border-radius: 3px 3px 3px 0;
    background:
      linear-gradient(currentColor, currentColor) center 4px / 7px 1px,
      linear-gradient(currentColor, currentColor) center 8px / 7px 1px;
    background-repeat: no-repeat;
  }

  .nav-nudges {
    border: 1px solid;
    border-radius: 50%;
  }

  .nav-nudges::after {
    position: absolute;
    top: 2px;
    left: 6px;
    width: 4px;
    height: 5px;
    border-bottom: 1px solid;
    border-left: 1px solid;
    content: "";
  }

  .timezone {
    margin: auto 0 0;
    padding: 16px 8px 0;
    border-top: 1px solid #413351;
    color: #eee5f6;
    font-size: 13px;
  }

  .timezone span {
    display: block;
    margin-bottom: 3px;
    color: #b9a9cf;
    font-size: 12px;
  }

  .dashboard {
    width: min(100%, 1440px);
    margin-inline: auto;
    padding: 32px clamp(24px, 3vw, 52px) 64px;
  }

  .hero {
    position: relative;
    isolation: isolate;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(185px, 225px);
    align-items: center;
    gap: 26px;
    min-height: 228px;
    padding: clamp(26px, 3vw, 42px);
    border: 1px solid #5a4180;
    border-radius: 22px;
    background: linear-gradient(112deg, #33224f 12%, #492d6f 66%, #5c3d84);
    color: #fff;
    box-shadow: 0 10px 28px #2d19471f;
    --focus: #e4d3ff;
  }

  .hero::before {
    position: absolute;
    z-index: -1;
    inset: 0;
    border-radius: inherit;
    background: repeating-radial-gradient(
      circle at 88% 123%, transparent 0 36px, #dac4ff24 37px 38px, transparent 39px 50px
    );
    mask-image: linear-gradient(to right, transparent 38%, black 83%);
    content: "";
  }

  .demo-label {
    display: inline-block;
    padding: 4px 11px;
    border: 1px solid #ba9de5;
    border-radius: 20px;
    color: #f2e7ff;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.09em;
    text-transform: uppercase;
  }

  h1 {
    margin: 12px 0 8px;
    font-size: clamp(33px, 4vw, 58px);
    font-weight: 720;
    line-height: 1.03;
    letter-spacing: -0.055em;
  }

  .hero-copy p {
    max-width: 40ch;
    margin: 0;
    color: #ede0fa;
    font-size: 15px;
  }

  .queue-overview {
    display: grid;
    justify-items: start;
    gap: 4px;
    padding: 16px 18px;
    border: 1px solid #d5c0ff56;
    border-radius: 14px;
    background: #25153b80;
  }

  .queue-overview p {
    margin: 0;
    color: #e4d3f8;
    font-size: 13px;
  }

  .queue-overview strong {
    font-size: 40px;
    line-height: 1;
    letter-spacing: -0.06em;
    font-variant-numeric: tabular-nums;
  }

  .queue-overview a {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    color: #fff;
    font-size: 13px;
    font-weight: 650;
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  .queue-overview a:hover { color: #e0cbff; }

  section { margin-top: 34px; }

  .section-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px 16px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }

  h2 {
    margin: 0;
    scroll-margin-top: 20px;
    font-size: clamp(22px, 2vw, 27px);
    font-weight: 720;
    line-height: 1.2;
    letter-spacing: -0.035em;
  }

  .section-meta, .table-hint {
    color: var(--muted);
    font-size: 13px;
  }

  .metrics {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin: 0;
  }

  .metric, .queue-item, .empty, .table-wrap, .nudge-card {
    min-width: 0;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  .metric {
    padding: 14px 16px 15px;
    overflow-wrap: anywhere;
  }

  .metric-featured {
    border-color: color-mix(in srgb, var(--accent) 24%, var(--line));
    background: var(--accent-bg);
  }

  .metric dt {
    min-height: 2.65em;
    color: var(--muted);
    font-size: 13px;
    font-weight: 600;
    line-height: 1.32;
  }

  .metric-value {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
    margin: 6px 0 0;
    font-size: clamp(24px, 2.65vw, 39px);
    font-weight: 720;
    line-height: 1.08;
    letter-spacing: -0.055em;
    font-variant-numeric: tabular-nums;
  }

  .metric-featured .metric-value { color: var(--accent); }
  .metric-value.no-data { font-size: 20px; letter-spacing: -0.025em; }

  .metric-share {
    padding: 3px 7px;
    border-radius: 6px;
    background: var(--accent-bg);
    color: var(--accent);
    font-size: 12px;
    letter-spacing: 0;
  }

  .metric-unit { font-size: 15px; letter-spacing: 0; }

  .metric-note {
    margin: 8px 0 0;
    color: var(--muted);
    font-size: 12px;
    line-height: 1.4;
  }

  .empty {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    padding: 17px 19px;
    color: var(--muted);
  }

  .empty-mark {
    display: grid;
    width: 25px;
    height: 25px;
    place-items: center;
    border-radius: 50%;
    background: var(--positive-bg);
    color: var(--positive);
    font-weight: 700;
  }

  .queue-list { display: grid; gap: 14px; }
  .queue-item, .nudge-card { padding: clamp(14px, 2vw, 24px); }

  .queue-item-header {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    justify-content: space-between;
    gap: 10px 16px;
    margin-bottom: 14px;
    overflow-wrap: anywhere;
  }

  .queue-item-header h3 {
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.025em;
  }

  .queue-meta {
    margin: 2px 0 0;
    color: var(--muted);
    font-size: 13px;
  }

  .tag {
    display: inline-block;
    padding: 4px 9px;
    border-radius: 20px;
    background: var(--subtle);
    color: var(--muted);
    font-size: 12px;
    font-weight: 650;
    line-height: 1.4;
  }

  .tag.accent { background: var(--accent-bg); color: var(--accent); }
  .tag.urgent { background: var(--urgent-bg); color: var(--urgent); }
  .tag.attention { background: var(--attention-bg); color: var(--attention); }
  .tag.positive { background: var(--positive-bg); color: var(--positive); }

  .queue-context {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 12px;
  }

  .queue-context.with-opinion { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }

  .student-message, .ai-opinion {
    padding: 13px 15px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--subtle);
    overflow-wrap: anywhere;
  }

  .ai-opinion { background: var(--surface); }
  .ai-opinion summary { cursor: pointer; }
  .ai-opinion summary::marker { color: var(--accent); }
  .ai-opinion summary, .message-label, label { font-size: 13px; font-weight: 700; }
  .message-label { margin: 0; }

  .message-text {
    margin: 6px 0 0;
    font: inherit;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .ai-flags, .criterion-note, .field-hint {
    color: var(--muted);
    font-size: 13px;
  }

  .ai-flags { margin: 8px 0 0; }
  .criterion-note { display: block; }
  .criteria { margin: 10px 0 0; padding: 0; list-style: none; }
  .criteria + .message-label { margin-top: 12px; }
  .ai-opinion summary + .message-label, .ai-flags + .message-label { margin-top: 10px; }

  .criteria li {
    display: flex;
    align-items: start;
    gap: 8px;
    margin-top: 7px;
    font-size: 14px;
  }

  .criterion-mark {
    flex: 0 0 20px;
    border-radius: 6px;
    text-align: center;
    font-weight: 700;
    line-height: 20px;
  }

  .criterion-mark.met { background: var(--positive-bg); color: var(--positive); }
  .criterion-mark.unmet { background: var(--urgent-bg); color: var(--urgent); }

  .queue-form {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }

  label { display: block; }
  .field-hint { margin: 4px 0 0; }

  textarea, select, button {
    min-height: 44px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }

  textarea, select { display: block; width: 100%; margin-top: 7px; padding: 9px 11px; }
  textarea { min-height: 88px; resize: vertical; }
  select { padding-right: 24px; }

  button {
    padding: 8px 15px;
    font-size: 14px;
    font-weight: 650;
    cursor: pointer;
  }

  button:hover { background: var(--subtle); border-color: var(--muted); }
  button.primary { border-color: var(--primary); background: var(--primary); color: var(--on-primary); }
  button.primary:hover { border-color: var(--primary-hover); background: var(--primary-hover); }

  .form-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }

  .table-hint { display: none; margin: 0 0 8px; }
  .table-wrap { max-width: 100%; overflow-x: auto; }

  table {
    width: 100%;
    min-width: 880px;
    border-collapse: collapse;
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  th, td {
    padding: 11px 12px;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }

  thead th {
    background: var(--subtle);
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
  }

  tbody th { font-weight: 650; }
  tbody tr:hover { background: var(--subtle); }
  tbody tr:last-child > * { border-bottom: 0; }
  time { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .attempt { text-align: center; }

  .nudge-rule { max-width: 75ch; margin: 0; color: var(--muted); }

  .nudge-form {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 10px;
    margin: 14px 0 8px;
  }

  .nudge-field { flex: 1 1 220px; min-width: 0; max-width: 380px; }

  .flash {
    margin-top: 16px;
    padding: 11px 14px;
    border-radius: 9px;
    font-weight: 600;
  }

  .nudge-card .flash { margin: 0 0 12px; }
  .flash.done { background: var(--positive-bg); color: var(--positive); }
  .flash.error { background: var(--urgent-bg); color: var(--urgent); }

  @media (max-width: 1180px) {
    .table-hint { display: block; }
  }

  @media (max-width: 1040px) {
    body { grid-template-columns: 194px minmax(0, 1fr); }
    .sidebar { padding-inline: 12px; }
    .panel-nav a { gap: 9px; padding-inline: 8px; }
    .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .metric dt { min-height: auto; }
  }

  @media (max-width: 820px) {
    body { display: block; }
    .sidebar {
      position: static;
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: center;
      gap: 12px;
      min-height: auto;
      padding: 12px 16px;
      border-right: 0;
    }
    .brand { padding: 0; }
    .brand-mark { width: 32px; height: 32px; border-radius: 9px; }
    .panel-nav {
      grid-column: 1 / -1;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      margin: 0;
    }
    .panel-nav a { gap: 8px; padding-inline: 9px; font-size: 13px; }
    .timezone { grid-row: 1; grid-column: 2; margin: 0; padding: 0; border: 0; }
    .timezone span { display: none; }
    .dashboard { padding: 18px 16px 40px; }
    .hero { min-height: auto; }
    .queue-context.with-opinion { grid-template-columns: minmax(0, 1fr); }
  }

  @media (max-width: 540px) {
    .panel-nav { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .hero { grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 20px; border-radius: 16px; }
    .hero::before { mask-image: linear-gradient(to right, transparent 20%, black); }
    .queue-overview {
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: end;
      padding: 11px 14px;
    }
    .queue-overview p { grid-column: 1 / -1; }
    .queue-overview strong { font-size: 34px; }
    section { margin-top: 24px; }
    .metrics { gap: 8px; }
    .metric { padding: 11px 12px; }
    .form-actions button, .nudge-form button, .nudge-field { width: 100%; max-width: none; }
  }
</style>`;

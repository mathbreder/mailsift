const LINE_PATTERN = /^(\S+) (INFO|WARN|ERROR) (.*)$/;

const ALLOWED_MESSAGES = [
  /^Mailsift loaded\./,
  /^loaded build /,
  /^Context menu: .*(triggered|requested)\.?$/,
  /^Auto-analysis/,
  /^Starting classification with provider=/,
  /^Classification (result|completed successfully)/,
  /^Security analysis completed successfully/,
  /^Security verdict: classification=/,
  /^(Tags applied to|Tags on|Security tags applied to|Tag created:)/,
  /^(History entry saved|Security verdict history entry saved)/,
  /^\[experiment\] (Sending request|Response received)/,
  /^Failed to /,
];

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_PATTERN = /https?:\/\/\S+/g;
const SUBJECT_PATTERN = /subject="[^"]*"/g;

export function redactText(text) {
  return text
    .replace(SUBJECT_PATTERN, 'subject=[oculto]')
    .replace(EMAIL_PATTERN, '[email]')
    .replace(URL_PATTERN, '[url]');
}

export function filterLogLines(lines) {
  const kept = [];
  let hidden = 0;

  for (const line of lines) {
    const match = line.match(LINE_PATTERN);
    if (!match) {
      hidden++;
      continue;
    }
    const [, timestamp, level, message] = match;
    if (!ALLOWED_MESSAGES.some((pattern) => pattern.test(message))) {
      hidden++;
      continue;
    }
    kept.push(`${timestamp} ${level} ${redactText(message)}`);
  }

  return { kept, hidden };
}

export function log(level, message, details = {}) {
  const record = {
    time: new Date().toISOString(),
    level,
    message,
    ...details
  };
  const line = JSON.stringify(record);
  if (level === "error") console.error(line);
  else console.log(line);
}

const crypto = require("crypto");

function createMailer(nodemailer) {
  let transporter = null;
  let fingerprint = "";

  function getTransport(config) {
    const smtp = config.smtp || {};
    const nextFingerprint = crypto.createHash("sha256").update(JSON.stringify(smtp)).digest("hex");
    if (transporter && fingerprint === nextFingerprint) return transporter;
    transporter?.close?.();
    transporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 2,
      maxMessages: 50,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
      host: smtp.host,
      port: Number(smtp.port || 587),
      secure: Boolean(smtp.secure),
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass || "" } : undefined,
    });
    fingerprint = nextFingerprint;
    return transporter;
  }

  function close() {
    transporter?.close?.();
    transporter = null;
    fingerprint = "";
  }

  return { getTransport, close };
}

module.exports = { createMailer };

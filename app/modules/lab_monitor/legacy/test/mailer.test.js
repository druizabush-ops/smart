const test = require("node:test");
const assert = require("node:assert/strict");
const { createMailer } = require("../app/services/mailer");

test("mailer reuses a pooled transport and rotates it after config changes", () => {
  const created = [];
  const nodemailer = {
    createTransport(options) {
      const transport = { options, closed: false, close() { this.closed = true; } };
      created.push(transport);
      return transport;
    },
  };
  const mailer = createMailer(nodemailer);
  const config = { smtp: { host: "smtp.test", port: 587, user: "user", pass: "secret" } };

  const first = mailer.getTransport(config);
  const reused = mailer.getTransport(config);
  assert.equal(reused, first);
  assert.equal(created.length, 1);
  assert.equal(first.options.pool, true);
  assert.equal(first.options.connectionTimeout, 15000);
  assert.equal(first.options.socketTimeout, 30000);

  const second = mailer.getTransport({ smtp: { ...config.smtp, port: 465, secure: true } });
  assert.notEqual(second, first);
  assert.equal(first.closed, true);
  assert.equal(created.length, 2);
  mailer.close();
  assert.equal(second.closed, true);
});

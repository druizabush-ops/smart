const test = require("node:test");
const assert = require("node:assert/strict");
const { MisClient, splitAppointmentRange } = require("../app/services/misClient");

test("appointment ranges longer than 31 days are split into accepted chunks", () => {
  const chunks = splitAppointmentRange({
    from: new Date(2026, 6, 1, 0, 0),
    to: new Date(2026, 7, 4, 23, 59),
  });

  assert.deepEqual(
    chunks.map(({ dateFrom, dateTo }) => [dateFrom, dateTo]),
    [
      ["01.07.2026 00:00", "31.07.2026 23:59"],
      ["01.08.2026 00:00", "04.08.2026 23:59"],
    ],
  );
});

test("getAppointments combines chunks and removes duplicate appointment ids", async () => {
  const client = new MisClient({ doctorId: "doctor-1", clinicId: "clinic-1" });
  const calls = [];
  client.call = async (method, params) => {
    calls.push({ method, params });
    return calls.length === 1 ? [{ id: 1 }, { id: 2 }] : [{ id: 2 }, { id: 3 }];
  };

  const appointments = await client.getAppointments({
    from: new Date(2026, 6, 1, 0, 0),
    to: new Date(2026, 7, 4, 23, 59),
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map(({ params }) => [params.date_from, params.date_to]),
    [
      ["01.07.2026 00:00", "31.07.2026 23:59"],
      ["01.08.2026 00:00", "04.08.2026 23:59"],
    ],
  );
  assert.deepEqual(appointments.map(({ id }) => id), [1, 2, 3]);
});

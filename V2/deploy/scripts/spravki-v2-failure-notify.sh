#!/usr/bin/env bash
set -u

UNIT="${1:-spravki-v2.service}"
ALERT_TO="${ADMIN_ALERT_EMAIL:-${ALERT_EMAIL:-}}"
ALERT_FROM="${ADMIN_ALERT_FROM:-spravki-v2@$(hostname -f 2>/dev/null || hostname)}"
LOG_ROOT="${DATA_DIR:-/var/lib/spravki-v2}"
LOG_LINES="${ALERT_LOG_LINES:-300}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
ALERT_DIR="${LOG_ROOT}/alerts"
LOG_FILE="${ALERT_DIR}/${UNIT}-${TIMESTAMP}.log"

mkdir -p "${ALERT_DIR}"

{
  echo "сервер упал"
  echo "unit: ${UNIT}"
  echo "host: $(hostname -f 2>/dev/null || hostname)"
  echo "time: $(date --iso-8601=seconds)"
  echo
  echo "systemctl status:"
  systemctl status "${UNIT}" --no-pager -l || true
  echo
  echo "journalctl:"
  journalctl -u "${UNIT}" -n "${LOG_LINES}" --no-pager -l || true
} > "${LOG_FILE}" 2>&1

chmod 600 "${LOG_FILE}"

if [[ -z "${ALERT_TO}" ]]; then
  logger -t spravki-v2-failure-notify "ADMIN_ALERT_EMAIL is empty; saved log to ${LOG_FILE}"
  exit 0
fi

SUBJECT="сервер упал: ${UNIT}"
BODY="сервер упал

Unit: ${UNIT}
Host: $(hostname -f 2>/dev/null || hostname)
Time: $(date --iso-8601=seconds)
Log file on server: ${LOG_FILE}
"

if [[ -x /usr/sbin/sendmail ]]; then
  BOUNDARY="spravki-v2-boundary-${TIMESTAMP}"
  SUBJECT_B64="$(printf '%s' "${SUBJECT}" | base64 -w 0)"
  {
    printf 'From: %s\n' "${ALERT_FROM}"
    printf 'To: %s\n' "${ALERT_TO}"
    printf 'Subject: =?UTF-8?B?%s?=\n' "${SUBJECT_B64}"
    printf 'MIME-Version: 1.0\n'
    printf 'Content-Type: multipart/mixed; boundary="%s"\n\n' "${BOUNDARY}"
    printf -- '--%s\n' "${BOUNDARY}"
    printf 'Content-Type: text/plain; charset=UTF-8\n'
    printf 'Content-Transfer-Encoding: 8bit\n\n'
    printf '%s\n\n' "${BODY}"
    printf -- '--%s\n' "${BOUNDARY}"
    printf 'Content-Type: text/plain; charset=UTF-8; name="%s"\n' "$(basename "${LOG_FILE}")"
    printf 'Content-Disposition: attachment; filename="%s"\n' "$(basename "${LOG_FILE}")"
    printf 'Content-Transfer-Encoding: base64\n\n'
    base64 -w 76 "${LOG_FILE}"
    printf '\n--%s--\n' "${BOUNDARY}"
  } | /usr/sbin/sendmail -t
  exit $?
fi

if command -v mail >/dev/null 2>&1; then
  {
    printf '%s\n\n' "${BODY}"
    cat "${LOG_FILE}"
  } | mail -s "${SUBJECT}" "${ALERT_TO}"
  exit $?
fi

logger -t spravki-v2-failure-notify "sendmail/mail not found; saved log to ${LOG_FILE}"
exit 0

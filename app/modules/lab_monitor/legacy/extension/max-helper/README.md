# SMART PO Лаборатория

Chrome/Chromium extension for the local Renovatio lab monitor.

## Install

1. Open Chrome.
2. Go to `chrome://extensions`.
3. Enable `Developer mode`.
4. Click `Load unpacked`.
5. Select this folder:
   `extension/max-helper`

## Workflow

1. In the local app, click `MAX` on a ready visit.
2. The app copies the patient phone to clipboard and opens MAX Web with a short-lived `rnovaLaunch` key.
3. The extension opens only for that launch key, shows a floating `Renovatio MAX` panel, and tries to fill the MAX phone search form.
4. Use the panel to copy the phone, copy the message, or send the PDF through the system clipboard.

## MIS detail refresh

1. Sign in to `https://app.rnova.org` in Chrome.
2. Open `https://app.rnova.org/appointments`.
3. The extension silently asks the local app for lab visits that still have no MIS lab request number.
4. For each visit, the content script requests the MIS detail endpoint from the already signed-in MIS page.
5. Chrome attaches the active MIS cookies automatically, including HttpOnly cookies that JavaScript cannot read.
6. Расширение отправляет результат в модуль SMART PO. Адрес по умолчанию: `http://127.0.0.1:4280/lab-monitor-app/`; также поддерживается локальный IP клиники на порту `4280`.

The same widget also checks Gemotest results through the lab widget API and sends downloaded PDF files back to the local app.

The extension also keeps the older cookie refresh diagnostic code, but the visible widget uses the direct detail/PDF refresh flow.

## Extension options

Откройте `chrome://extensions`, выберите `SMART PO Лаборатория`, затем откройте настройки расширения.

- `Тихая автопроверка`: hides the SMART widget on the MIS page during routine refreshes.
- `Показывать только ошибки`: shows the MIS widget only when the refresh fails.
- `Значок на сайтах`: controls the floating Gemotest badge on regular browser pages.
- `Скрывать после перехода`: dismisses the current Gemotest badge after opening SMART from it.

## Browser notification

When new ready Gemotest results appear and the local app marks them as unseen, the extension shows a small floating Gemotest badge on regular `http/https` pages. Clicking the badge focuses an already open SMART monitor tab or opens the last remembered SMART address. Closing the badge hides the current unseen batch until another result appears.

The MAX helper panel can be moved by the highlighted lower-right corner. The position is saved in Chrome extension storage.

After updating this extension, click `Reload` on `chrome://extensions` and refresh the local app tab.

## Limits

Browsers do not allow an extension to put PDF files into the web clipboard reliably. The `Скопировать PDF` button asks the local Renovatio app to put the PDF into the system clipboard as a file. Paste it into MAX with `Ctrl+V` on Windows or `Cmd+V` on macOS.

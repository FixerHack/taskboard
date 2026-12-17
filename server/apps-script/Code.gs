// Копія даних TaskBoard у цю Google Таблицю. Сервер (Cloudflare Worker) щохвилини надсилає сюди
// нові події й рядки аркуша «Задачі». Сайт сюди не звертається — лише Worker, із секретом.
//
// Встановлення:
//   1. Розширення → Apps Script → вставте цей код → Зберегти.
//   2. Запустіть функцію mirrorSecret() — у журналі виконання з'явиться секрет (один раз).
//   3. Розгорнути → Нове розгортання → Вебзастосунок: «Виконувати від імені: я», «Доступ: усі».
//   4. Адресу вебзастосунку і секрет передайте в налаштування Worker'а (див. server/README.md).

var JOURNAL = 'Журнал';
var TASKS = 'Задачі';

function mirrorSecret() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('MIRROR_SECRET');
  if (s) {
    Logger.log('Секрет уже створено. Новий — mirrorSecretNew().');
    return;
  }
  s = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props.setProperty('MIRROR_SECRET', s);
  Logger.log('MIRROR_SECRET: ' + s);
}

function mirrorSecretNew() {
  PropertiesService.getScriptProperties().deleteProperty('MIRROR_SECRET');
  mirrorSecret();
}

// Значення, що починаються з = + - @, Таблиця сприйняла б як формулу — апостроф робить їх текстом
function text_(v) {
  var s = v === null || v === undefined ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (header) {
      sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  }
  return sh;
}

function doGet() {
  return out_({ ok: true, service: 'taskboard-mirror' });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: 'bad-json' });
  }
  var secret = PropertiesService.getScriptProperties().getProperty('MIRROR_SECRET');
  if (!secret || req.secret !== secret) return out_({ ok: false, error: 'forbidden' });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var props = PropertiesService.getScriptProperties();
    var last = Number(props.getProperty('LAST_SEQ') || 0);
    var rows = (req.events || []).filter(function (r) {
      return Array.isArray(r) && typeof r[0] === 'number' && r[0] > last;
    });
    if (rows.length) {
      var j = sheet_(JOURNAL, ['№', 'Час', 'Автор', 'Тип', 'Подія (JSON)']);
      // Текстовий формат, щоб Таблиця не перетворила значення на числа чи дати
      var range = j.getRange(j.getLastRow() + 1, 1, rows.length, 5);
      range.setNumberFormat('@');
      range.setValues(
        rows.map(function (r) {
          return [text_(r[0]), text_(r[1]), text_(r[2]), text_(r[3]), text_(String(r[4]).slice(0, 49000))];
        }),
      );
      last = rows[rows.length - 1][0];
      props.setProperty('LAST_SEQ', String(last));
    }
    if (Array.isArray(req.tasks) && req.tasks.length) {
      var t = sheet_(TASKS);
      t.clearContents();
      var width = req.tasks[0].length;
      var data = req.tasks.map(function (r) {
        var row = [];
        for (var i = 0; i < width; i++) row.push(text_(r[i]));
        return row;
      });
      var tr = t.getRange(1, 1, data.length, width);
      tr.setNumberFormat('@');
      tr.setValues(data);
      t.getRange(1, 1, 1, width).setFontWeight('bold');
      t.setFrozenRows(1);
    }
    return out_({ ok: true, last: last });
  } finally {
    lock.releaseLock();
  }
}

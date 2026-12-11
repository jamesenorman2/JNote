/**
 * JNote email capture (Google Apps Script).
 *
 * Every email thread you label "JNote" becomes a page in My Drive/0 - Ai Brain/JNote/Inbox,
 * with its attachments saved beside it. The label is then swapped for "JNote/done".
 *
 * Setup (once): script.google.com > New project > paste this file > Save >
 * choose the function "setup" > Run (approve the Gmail and Drive permissions).
 * It creates the labels and a trigger that checks every 10 minutes.
 */
var CONFIG = {
  LABEL: 'JNote',
  DONE_LABEL: 'JNote/done',
  PARENT_FOLDER: '0 - Ai Brain',
  ROOT_FOLDER: 'JNote',
  MAX_ATTACHMENT_BYTES: 25 * 1024 * 1024,
};

function setup() {
  GmailApp.getUserLabelByName(CONFIG.LABEL) || GmailApp.createLabel(CONFIG.LABEL);
  GmailApp.getUserLabelByName(CONFIG.DONE_LABEL) || GmailApp.createLabel(CONFIG.DONE_LABEL);
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'captureLabelledEmail') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('captureLabelledEmail').timeBased().everyMinutes(10).create();
  captureLabelledEmail();
}

// Same 26-character id style JNote uses for pages (ULID: time + randomness, Crockford base32).
function newId() {
  var chars = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  var t = Date.now(), time = '';
  for (var i = 0; i < 10; i++) { time = chars.charAt(t % 32) + time; t = Math.floor(t / 32); }
  var rand = '';
  for (var j = 0; j < 16; j++) rand += chars.charAt(Math.floor(Math.random() * 32));
  return time + rand;
}

function safeFileName(s, fallback) {
  var n = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  return n || fallback;
}

/** A line of email text must not turn into a heading, list or code by accident. */
function escapeLine(line) {
  return line.replace(/^(\s*)([#>+\-*]|\d+[.)]|```)/, '$1\\$2');
}

function quoteYaml(s) { return JSON.stringify(String(s)); }

/**
 * Turn one thread (already read from Gmail) into the page file.
 * thread = { subject, messages: [{ from, to, date: Date, body, attachments: [{name, isImage}] }] }
 */
function threadToPage(thread, id, now) {
  var first = thread.messages[0];
  var title = (thread.subject || '(no subject)').replace(/\s+/g, ' ').trim().slice(0, 120);
  var out = [];
  thread.messages.forEach(function (m, i) {
    out.push('**From:** ' + m.from + '  ');
    if (m.to) out.push('**To:** ' + m.to + '  ');
    out.push('**Date:** ' + m.date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC', '');
    var lines = String(m.body || '').replace(/\r\n?/g, '\n').split('\n');
    if (i > 0) lines = lines.filter(function (l) { return !/^\s*>/.test(l); }); // drop quoted history in replies
    out.push(lines.map(escapeLine).join('\n').replace(/\n{3,}/g, '\n\n').trim(), '');
    (m.attachments || []).forEach(function (a) {
      var path = '_attachments/' + id + '/' + a.storedName;
      out.push((a.isImage ? '!' : '') + '[' + a.name.replace(/[\[\]]/g, ' ') + '](' + path.replace(/ /g, '%20') + ')', '');
    });
    if (i < thread.messages.length - 1) out.push('---', '');
  });
  var header = [
    '---',
    'id: ' + id,
    'title: ' + quoteYaml(title),
    'created: ' + first.date.toISOString(),
    'modified: ' + now.toISOString(),
    'tags: [email]',
    'layout: flow',
    'source: gmail',
    'from: ' + quoteYaml(first.from),
    '---',
    '',
  ].join('\n');
  return { title: title, fileName: safeFileName(title, 'Email') + '.md', content: header + out.join('\n').trim() + '\n' };
}

function findFolder(parent, name) {
  var it = parent.getFoldersByName(name);
  if (!it.hasNext()) throw new Error('Folder not found: ' + name + '. Open JNote once so it creates its folders.');
  return it.next();
}

function inboxFolder() {
  var root = findFolder(findFolder(DriveApp.getRootFolder(), CONFIG.PARENT_FOLDER), CONFIG.ROOT_FOLDER);
  // The Inbox may have been deleted in the app: make a new one rather than stop (the app shows it as an ordinary notebook).
  var it = root.getFoldersByName('Inbox');
  return it.hasNext() ? it.next() : root.createFolder('Inbox');
}

function uniqueName(folder, name) {
  var base = name.replace(/\.md$/i, ''), n = name, i = 2;
  while (folder.getFilesByName(n).hasNext()) n = base + ' (' + i++ + ').md';
  return n;
}

function captureLabelledEmail() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var label = GmailApp.getUserLabelByName(CONFIG.LABEL);
    var done = GmailApp.getUserLabelByName(CONFIG.DONE_LABEL) || GmailApp.createLabel(CONFIG.DONE_LABEL);
    if (!label) return;
    var inbox = inboxFolder();
    label.getThreads(0, 50).forEach(function (t) {
      var id = newId();
      var attFolder = null;
      var messages = t.getMessages().map(function (m) {
        var atts = m.getAttachments({ includeInlineImages: false, includeAttachments: true }).filter(function (a) {
          return a.getSize() <= CONFIG.MAX_ATTACHMENT_BYTES;
        }).map(function (a) {
          if (!attFolder) {
            var top = inbox.getFoldersByName('_attachments');
            var root = top.hasNext() ? top.next() : inbox.createFolder('_attachments');
            attFolder = root.createFolder(id);
          }
          var name = safeFileName(a.getName(), 'attachment');
          var stored = name, n = 2;
          while (attFolder.getFilesByName(stored).hasNext()) stored = n++ + '-' + name;
          attFolder.createFile(a.copyBlob().setName(stored));
          return { name: name, storedName: stored, isImage: /^image\//.test(a.getContentType()) };
        });
        return { from: m.getFrom(), to: m.getTo(), date: m.getDate(), body: m.getPlainBody(), attachments: atts };
      });
      var page = threadToPage({ subject: t.getFirstMessageSubject(), messages: messages }, id, new Date());
      inbox.createFile(uniqueName(inbox, page.fileName), page.content, 'text/markdown');
      t.removeLabel(label);
      t.addLabel(done);
    });
  } finally {
    lock.releaseLock();
  }
}

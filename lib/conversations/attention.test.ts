import { activeSnoozes, resolveSnoozes, snoozeKey } from "./attention-snooze";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { attentionQuery, attentionPageSize, type AttentionView } from "./attention";

// SQLite fixture dates are already UTC milliseconds.
function sqliteText(query: ReturnType<typeof attentionQuery>) {
    return query.sql.replaceAll("::timestamptz AT TIME ZONE 'UTC'", "");
}

function fixture(t: TestContext) {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec(`
        CREATE TABLE Contact(id TEXT PRIMARY KEY, locationId, assignedUserId);
        CREATE TABLE Conversation(id TEXT PRIMARY KEY, locationId, contactId, archivedAt, deletedAt, unreadCount, lastMessageAt DEFAULT 0, status DEFAULT 'open');
        CREATE TABLE Message(id TEXT PRIMARY KEY, conversationId, type, direction, status, createdAt, source);
        CREATE TABLE AiSuggestedResponse(locationId, contactId, conversationId, status, body, expiresAt, createdAt);
        CREATE TABLE ContactTask(locationId, contactId, conversationId, status, dueAt, completedAt, deletedAt);
        INSERT INTO Contact VALUES ('a','here','me'), ('b','here','other'), ('c','away','me');
        INSERT INTO Conversation(id,locationId,contactId,archivedAt,deletedAt,unreadCount) VALUES ('chat','here','a',NULL,NULL,0), ('other','here','b',NULL,NULL,1),
            ('away','away','c',NULL,NULL,1), ('mismatch','here','c',NULL,NULL,1),
            ('archive','here','a',1,NULL,1), ('trash','here','a',NULL,1,1);
        INSERT INTO Message(id,conversationId,type,direction,status,createdAt) SELECT id,id,'TYPE_SMS','inbound','read',10 FROM Conversation;
    `);
    function results(view: AttentionView, assigned: string | undefined, offset = 0, snoozed: string[] = []) {
        const query = attentionQuery("here", assigned, view, offset, new Date(100), 0, snoozed);
        const values = query.values.map(value => value instanceof Date ? value.getTime() : value as string | number);
        return db.prepare(sqliteText(query)).all(...values).map(row => [row.id, row.reasonAt]);
    }
    return { db, results };
}

test("read inbound stays actionable, including after a note, failed send and out-of-order import", t => {
    const { db, results } = fixture(t);
    db.exec(`INSERT INTO Message(id,conversationId,type,direction,status,createdAt) VALUES
        ('note','chat','TYPE_NOTE','outbound','sent',30),
        ('failed','chat','TYPE_SMS','outbound','failed',25),
        ('queued','chat','TYPE_SMS','outbound','queued',20),
        ('old','chat','TYPE_SMS','outbound','sent',5)`);
    db.exec("INSERT INTO Message VALUES ('internal','chat','TYPE_SMS','outbound','sent',31,'ai_property_evidence')");
    assert.deepEqual(results("reply", "me"), [["chat", 10]]);
    assert.deepEqual(results("reply", undefined), [["chat", 10], ["other", 10]]);
    assert.deepEqual(results("waiting", "me"), []);
    db.exec("INSERT INTO Message(id,conversationId,type,direction,status,createdAt) VALUES ('sent','chat','TYPE_SMS','outbound','sent',15)");
    assert.deepEqual(results("reply", "me"), []);
    assert.deepEqual(results("waiting", "me"), [["chat", 15]]);
    db.exec("UPDATE Contact SET assignedUserId='other' WHERE id='a'");
    assert.deepEqual(results("waiting", "me"), []);
});

test("only current matching drafts and open due tasks qualify, including contact-only tasks", t => {
    const { db, results } = fixture(t);
    db.exec(`
        INSERT INTO AiSuggestedResponse VALUES
            ('here','b','chat','pending','wrong contact',NULL,90),
            ('away','a','chat','pending','wrong location',NULL,90),
            ('here','a','chat','pending','expired',100,90),
            ('here','a','chat','sent','sent',NULL,90);
        INSERT INTO ContactTask VALUES
            ('here','a','chat','open',101,NULL,NULL), ('here','a','chat','completed',5,5,NULL),
            ('here','a','chat','open',1,NULL,1), ('away','a','chat','open',2,NULL,NULL),
            ('here','b','chat','open',3,NULL,NULL);
    `);
    assert.deepEqual(results("ready", "me"), []);
    assert.deepEqual(results("due", "me"), []);
    db.exec(`
        INSERT INTO AiSuggestedResponse VALUES ('here','a','chat','pending','draft',101,70);
        INSERT INTO ContactTask VALUES ('here','a',NULL,'open',100,NULL,NULL);
    `);
    assert.deepEqual(results("ready", "me"), [["chat", 70]]);
    assert.deepEqual(results("due", "me"), [["chat", 100]]);
    db.exec("UPDATE Conversation SET lastMessageAt=80 WHERE id='chat'");
    assert.deepEqual(results("ready", "me"), []);
});

test("equal dates use stable ID order across page boundaries", t => {
    const { db, results } = fixture(t);
    for (let i = 0; i < attentionPageSize; i++) {
        db.prepare("INSERT INTO Conversation(id,locationId,contactId,archivedAt,deletedAt,unreadCount) VALUES (?, 'here','a',NULL,NULL,0)").run(String(i));
        db.prepare("INSERT INTO Message(id,conversationId,type,direction,status,createdAt) VALUES (?,?,'TYPE_SMS','inbound','received',10)").run(String(i), String(i));
    }
    assert.equal(results("reply", "me").length, attentionPageSize + 1);
    assert.deepEqual(results("reply", "me", attentionPageSize), [["chat", 10]]);
});

test("an optional waiting reminder disappears on a reply and never hides an explicit due task", t => {
    const { db } = fixture(t);
    const results = (days: number, now: number) => {
        const query = attentionQuery("here", "me", "due", 0, new Date(now), days);
        const values = query.values.map(value => value instanceof Date ? value.getTime() : value as string | number);
        return db.prepare(sqliteText(query)).all(...values).map(row => [row.id, row.reasonAt, row.waitingReminder]);
    };
    const due = 86_400_000 + 20;
    db.exec("INSERT INTO Message VALUES ('sent','chat','TYPE_SMS','outbound','sent',20,NULL)");
    assert.deepEqual(results(0, due), []);
    assert.deepEqual(results(1, due - 1), []);
    assert.deepEqual(results(1, due), [["chat", 20, 1]]);
    db.exec("UPDATE Conversation SET status='closed'");
    assert.deepEqual(results(1, due), []);
    db.exec("UPDATE Conversation SET status='open'");
    db.exec("INSERT INTO ContactTask VALUES ('here','a','chat','open',40,NULL,NULL)");
    assert.deepEqual(results(1, due), [["chat", 40, 0]]);
    db.exec("INSERT INTO Message VALUES ('answer','chat','TYPE_SMS','inbound','read',50,NULL)");
    assert.deepEqual(results(1, due), [["chat", 40, 0]]);
    db.exec("UPDATE ContactTask SET status='completed'");
    assert.deepEqual(results(1, due), []);
});

test("personal snooze hides both queues until expiry or a new inbound with the same timestamp", t => {
    const { db, results } = fixture(t);
    db.exec("INSERT INTO ContactTask VALUES ('here','a','chat','open',40,NULL,NULL)");
    const saved = { id: "chat", inbound: 1, until: 150 };
    assert.notEqual(snoozeKey("me", "here"), snoozeKey("other", "here"));
    assert.notEqual(snoozeKey("me", "here"), snoozeKey("me", "away"));
    assert.deepEqual(activeSnoozes([saved, null, { ...saved, inbound: -1 }], 150), []);
    const entries = activeSnoozes([saved], 100);
    const read = () => resolveSnoozes(entries, new Map([["chat", Number(db.prepare(
        "SELECT COUNT(*) AS n FROM Message WHERE conversationId='chat' AND direction='inbound'"
    ).get()?.n)]]));
    const ids = [...read().asleep.keys()];
    assert.deepEqual(results("reply", "me", 0, ids), []);
    assert.deepEqual(results("due", "me", 0, ids), []);
    assert.deepEqual(results("snoozed", "me", 0, [...ids, "other", "away"]), [["chat", 100]]);
    assert.deepEqual(resolveSnoozes(entries, new Map()).woke, []);
    db.exec("INSERT INTO Message VALUES ('z','chat','TYPE_SMS','inbound','read',10,NULL)");
    const after = read();
    assert.deepEqual(after.woke, [saved]);
    assert.deepEqual(results("reply", "me", 0, [...after.asleep.keys()]), [["chat", 10]]);
    assert.deepEqual(results("due", "me", 0, [...after.asleep.keys()]), [["chat", 40]]);
    assert.deepEqual(results("snoozed", "me", 0, [...after.asleep.keys()]), []);
});

test("failed delivery clears after a successful retry and respects assignment", t => {
    const { db, results } = fixture(t);
    db.exec(`INSERT INTO Message SELECT 'attempt-'||id,id,'TYPE_SMS','outbound','undelivered',20,NULL FROM Conversation;
        INSERT INTO Message VALUES ('note','chat','NOTE','outbound','sent',21,NULL)`);
    assert.deepEqual(results("failed", "me"), [["chat", 20]]);
    assert.deepEqual(results("reply", "me"), [["chat", 10]]);
    db.exec("INSERT INTO Message VALUES ('retry','chat','TYPE_SMS','outbound','sent',22,NULL)");
    assert.deepEqual(results("failed", "me"), []);
    assert.deepEqual(results("failed", undefined), [["other", 20]]);
});

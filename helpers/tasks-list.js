// Prints the user's Evolution tasks as JSON, for the reminders widget:
//
//   gjs -m tasks-list.js                 -> list tasks
//   gjs -m tasks-list.js done <uid> 1|0  -> set completed state
//
// Output: [{uid, summary, due, completed}] sorted by due time.

import ECal from 'gi://ECal?version=2.0';
import EDataServer from 'gi://EDataServer?version=1.2';
import GLib from 'gi://GLib';
import ICalGLib from 'gi://ICalGLib?version=3.0';
import System from 'system';

const CONNECT_TIMEOUT_SECONDS = 5;

function toEpoch(time) {
    if (!time)
        return 0;
    try {
        if (time.is_date && time.is_date())
            return GLib.DateTime.new_local(time.get_year(), time.get_month(), time.get_day(), 0, 0, 0).to_unix();
        if (time.as_timet_with_zone) {
            const zone = time.get_timezone ? time.get_timezone() : null;
            if (zone)
                return time.as_timet_with_zone(zone);
        }
        if (time.as_timet)
            return time.as_timet();
    } catch (e) {}
    return 0;
}

function connectTasks(registry) {
    const clients = [];
    for (const source of registry.list_enabled(EDataServer.SOURCE_EXTENSION_TASK_LIST)) {
        const extension = source.get_extension(EDataServer.SOURCE_EXTENSION_TASK_LIST);
        if (extension.get_selected && !extension.get_selected())
            continue;
        try {
            const client = ECal.Client.connect_sync(source, ECal.ClientSourceType.TASKS,
                CONNECT_TIMEOUT_SECONDS, null);
            clients.push(client);
        } catch (e) {
            printerr(`tasklist: ${e.message}`);
        }
    }
    return clients;
}

function listTasks() {
    const registry = EDataServer.SourceRegistry.new_sync(null);
    const clients = connectTasks(registry);
    const start = GLib.DateTime.new_local(2020, 1, 1, 0, 0, 0).to_unix();
    const end = GLib.DateTime.new_local(2035, 12, 31, 0, 0, 0).to_unix();
    const tasks = [];
    const seen = new Set();

    for (const client of clients) {
        try {
            client.generate_instances_sync(start, end, null, (comp) => {
                try {
                    const uid = comp.get_uid?.() ?? '';
                    if (uid && seen.has(uid))
                        return true;
                    if (uid)
                        seen.add(uid);
                    const summary = comp.get_summary?.() ?? '';
                    if (!summary)
                        return true;
                    const status = comp.get_status?.();
                    const completed = status === ICalGLib.PropertyStatus.COMPLETED;
                    let due = 0;
                    try {
                        const d = comp.get_due?.();
                        due = toEpoch(d);
                    } catch (e) {}
                    tasks.push({uid, summary, due, completed});
                } catch (e) {}
                return true;
            });
        } catch (e) {
            printerr(`tasks list: ${e.message}`);
        }
    }

    tasks.sort((a, b) => {
        if (a.completed !== b.completed)
            return a.completed ? 1 : -1;
        return (a.due || 1e12) - (b.due || 1e12);
    });
    print(JSON.stringify(tasks));
    registry.run_dispose();
    return 0;
}

function setDone(uid, done) {
    const registry = EDataServer.SourceRegistry.new_sync(null);
    const clients = connectTasks(registry);
    for (const client of clients) {
        try {
            const obj = client.get_object_sync(uid, null, null);
            if (!obj)
                continue;
            const ical = obj.get_icalcomponent?.() ?? obj;
            ical.set_status(done ? ICalGLib.PropertyStatus.COMPLETED : ICalGLib.PropertyStatus.NEEDSACTION);
            client.modify_object_sync(obj, ECal.ObjModType.ALL, 0, null);
            print(JSON.stringify({ok: true}));
            registry.run_dispose();
            return 0;
        } catch (e) {
            printerr(`tasks done: ${e.message}`);
        }
    }
    print(JSON.stringify({ok: false}));
    registry.run_dispose();
    return 1;
}

const args = ARGV;
if (args[0] === 'done' && args[1])
    System.exit(setDone(args[1], args[2] === '1'));
else
    System.exit(listTasks());

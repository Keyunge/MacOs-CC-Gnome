// Tasks for the Reminders widget: runs helpers/tasks-list.js in its own
// process (like lib/calendarEvents.js), so a slow account never stalls Shell.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const REFRESH_MINUTES = 10;

export class RemindersClient {
    constructor(extension, onChanged) {
        this._helper = extension.dir.get_child('helpers').get_child('tasks-list.js').get_path();
        this._gjs = GLib.find_program_in_path('gjs');
        this._onChanged = onChanged;
        this._subprocess = null;
        this._refreshId = 0;
        this.tasks = [];
        this.loaded = false;
        this.failed = false;
    }

    start() {
        this.refresh();
        if (!this._refreshId) {
            this._refreshId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, REFRESH_MINUTES * 60, () => {
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _run(args, callback) {
        if (!this._gjs) {
            callback?.(null);
            return;
        }
        let proc;
        try {
            proc = Gio.Subprocess.new([this._gjs, '-m', this._helper, ...args],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            console.warn(`liquidglass-widgets: tasks: ${e.message}`);
            callback?.(null);
            return;
        }
        this._subprocess = proc;
        proc.communicate_utf8_async(null, null, (p, result) => {
            if (this._subprocess === proc)
                this._subprocess = null;
            try {
                const [, stdout] = p.communicate_utf8_finish(result);
                callback?.(p.get_successful() ? JSON.parse(stdout) : null);
            } catch (e) {
                console.warn(`liquidglass-widgets: tasks: ${e.message}`);
                callback?.(null);
            }
        });
    }

    refresh() {
        if (this._subprocess)
            return;
        this._run([], data => {
            if (Array.isArray(data)) {
                this.tasks = data;
                this.loaded = true;
                this.failed = false;
            } else {
                this.failed = true;
            }
            this._onChanged();
        });
    }

    setCompleted(task, done) {
        this._run(['done', task.uid, done ? '1' : '0'], () => this.refresh());
    }

    destroy() {
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._subprocess?.force_exit();
        this._onChanged = () => {};
    }
}

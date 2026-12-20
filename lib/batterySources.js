// Battery levels for the batteries widget: the laptop from UPower, and
// Bluetooth devices from BlueZ (the org.bluez.Battery1 interface, which the
// adapter exposes for connected devices that report their charge).
//
// Both services are read over D-Bus and watched for property changes. The
// widget asks for `devices` and paints the result.
//
// UPowerGlib is not used on purpose: calling get_display_device() more than
// once on the same client crashes in GJS.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const UPOWER = 'org.freedesktop.UPower';
const UPOWER_DEVICE_PATH = '/org/freedesktop/UPower/devices/DisplayDevice';
const UPOWER_DEVICE_IFACE = 'org.freedesktop.UPower.Device';
const BLUEZ = 'org.bluez';

const REFRESH_DELAY_MS = 250;

// Grid order: the laptop first, then the devices people carry.
const TYPE_ORDER = ['laptop', 'phone', 'watch', 'headphones', 'keyboard', 'mouse', 'gamepad', 'speaker', 'other'];

// BlueZ reports an icon name such as "audio-headphones"; the ring drawing
// only needs the rough kind of device.
function deviceType(icon) {
    switch ((icon ?? '').toLowerCase()) {
    case 'phone': return 'phone';
    case 'watch': return 'watch';
    case 'audio-headphones':
    case 'audio-headset': return 'headphones';
    case 'input-keyboard': return 'keyboard';
    case 'input-mouse':
    case 'input-tablet': return 'mouse';
    case 'input-gaming': return 'gamepad';
    case 'audio-speakers': return 'speaker';
    case 'computer': return 'laptop';
    default: return 'other';
    }
}

export class BatteryWatcher {
    constructor(onChanged) {
        this._onChanged = onChanged;
        this._laptop = null;
        this._bluetooth = [];
        this._refreshId = 0;
        this._subscriptions = [];
        this._bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, null);

        this._subscriptions.push(this._bus.signal_subscribe(
            UPOWER, 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
            null, null, Gio.DBusSignalFlags.NONE, () => this._updateLaptop()));
        for (const signal of ['InterfacesAdded', 'InterfacesRemoved', 'PropertiesChanged']) {
            this._subscriptions.push(this._bus.signal_subscribe(
                BLUEZ, null, signal, null, null, Gio.DBusSignalFlags.NONE,
                () => this._queueRefresh()));
        }

        this._updateLaptop();
        this._refresh();
    }

    // Up to four devices: the laptop with a battery, then Bluetooth devices
    // that report a charge.
    get devices() {
        const all = this._laptop ? [this._laptop, ...this._bluetooth] : [...this._bluetooth];
        all.sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type));
        return all.slice(0, 4);
    }

    // Re-read both sources, e.g. from the widget's menu.
    refresh() {
        this._updateLaptop();
        this._refresh();
    }

    // --- Laptop (UPower) ---

    _updateLaptop() {
        this._bus.call(UPOWER, UPOWER_DEVICE_PATH, 'org.freedesktop.DBus.Properties', 'GetAll',
            new GLib.Variant('(s)', [UPOWER_DEVICE_IFACE]), null, Gio.DBusCallFlags.NONE, 3000, null,
            (bus, result) => {
                let props = {};
                try {
                    [props] = bus.call_finish(result).deep_unpack();
                } catch (e) {
                    // UPower is not running; a desktop has no battery to show.
                }
                const present = props.IsPresent?.deep_unpack?.() ?? false;
                const percentage = props.Percentage?.deep_unpack?.() ?? -1;
                const model = props.Model?.deep_unpack?.() ?? '';
                // UPower State: 1=charging, 2=discharging, 4=fully charged.
                const state = props.State?.deep_unpack?.() ?? 0;
                const timeToEmpty = props.TimeToEmpty?.deep_unpack?.() ?? 0;
                this._laptop = present && percentage >= 0
                    ? {type: 'laptop', level: Math.round(percentage),
                        name: model || 'Laptop',
                        charging: state === 1 || state === 4,
                        timeRemaining: state === 2 ? timeToEmpty : 0}
                    : null;
                this._changed();
            });
    }

    // --- Bluetooth devices (BlueZ) ---

    // A burst of PropertiesChanged signals arrives on connect; read once.
    _queueRefresh() {
        if (this._refreshId)
            return;
        this._refreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REFRESH_DELAY_MS, () => {
            this._refreshId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _refresh() {
        this._bus.call(BLUEZ, '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects',
            null, null, Gio.DBusCallFlags.NONE, 3000, null,
            (bus, result) => {
                let objects;
                try {
                    [objects] = bus.call_finish(result).deep_unpack();
                } catch (e) {
                    return; // BlueZ went away; keep the last list.
                }

                const devices = [];
                for (const ifaces of Object.values(objects)) {
                    const device = ifaces['org.bluez.Device1'];
                    const battery = ifaces['org.bluez.Battery1'];
                    if (!device || !battery)
                        continue;
                    const percentage = battery.Percentage?.deep_unpack?.();
                    if (typeof percentage !== 'number')
                        continue;
                    devices.push({
                        type: deviceType(device.Icon?.deep_unpack?.()),
                        level: Math.round(percentage),
                        name: device.Alias?.deep_unpack?.() ?? device.Name?.deep_unpack?.() ?? '',
                    });
                }
                this._bluetooth = devices;
                this._changed();
            });
    }

    _changed() {
        this._onChanged?.();
    }

    destroy() {
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._refreshId = 0;
        for (const id of this._subscriptions)
            this._bus.signal_unsubscribe(id);
        this._subscriptions = [];
    }
}

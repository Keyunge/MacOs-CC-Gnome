// GLSL effect that works on GNOME Shell 50 and earlier and on GNOME Shell 51+.
//
// GNOME Shell <= 50: Shell.GLSLEffect, with add_glsl_snippet() in
// vfunc_build_pipeline() and uniforms set through their location.
// GNOME Shell 51: Shell.GLSLEffect was removed. Clutter.ShaderEffect with
// vfunc_get_static_snippet() replaces it, and uniforms are set by name.
//
// createGlassEffect() returns a registered class with the same setUniform()
// method on both paths, so the glass code does not need to know the version.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';

const LegacyGLSLEffect = Shell.GLSLEffect ?? null;

export const hasLegacyGLSLEffect = LegacyGLSLEffect !== null;

// GObject types are registered once per shell process, but this module can be
// evaluated more than once (one call per glass file, and again after a reload).
// A fixed GTypeName would then throw "Type name ... is already registered".
const TYPE_TOKEN = Math.random().toString(36).slice(2, 10);
let typeCounter = 0;

function nextTypeName(prefix, kind) {
    const cleanPrefix = prefix.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'ge';
    return `MacOsCC${cleanPrefix}${kind}${TYPE_TOKEN}${typeCounter++}`;
}

export function createGlassEffect({declarations, code, prefix, uniforms = []}) {
    if (LegacyGLSLEffect) {
        return GObject.registerClass(
        {GTypeName: nextTypeName(prefix, 'Legacy')},
        class LegacyGlassEffect extends LegacyGLSLEffect {
            _init() {
                super._init();
                this._locations = {};
                for (const name of uniforms)
                    this._locations[name] = this.get_uniform_location(`${prefix}${name}`);
            }

            vfunc_build_pipeline() {
                this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, declarations, code, true);
            }

            setUniform(name, values) {
                const location = this._locations[name];
                if (location === undefined || location < 0) {
                    // Location requested before the pipeline existed; retry once.
                    const retry = this.get_uniform_location(`${prefix}${name}`);
                    this._locations[name] = retry;
                    if (retry < 0)
                        return;
                    this.set_uniform_float(retry, values.length, values);
                    return;
                }
                this.set_uniform_float(location, values.length, values);
            }
        });
    }

    return GObject.registerClass(
    {GTypeName: nextTypeName(prefix, 'Shader')},
    class ShaderGlassEffect extends Clutter.ShaderEffect {
        vfunc_get_static_snippet() {
            const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, declarations, null);
            snippet.set_replace(code);
            return snippet;
        }

        setUniform(name, values) {
            this.set_uniform_float(`${prefix}${name}`, values.length, values);
        }
    });
}

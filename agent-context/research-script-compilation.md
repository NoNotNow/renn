# Browser compilation of user scripts

## Conclusion

Yes, a browser can run WebAssembly compiled from a restricted or separately typed language. Renn already compiles user JavaScript into callable functions, and browser engines can JIT-compile hot JavaScript to native machine code. A second compiler cannot be assumed to make existing scripts faster. Preserve JavaScript as the default and measure before introducing an optional numeric kernel path.

## Current execution

- Entity scripts are compiled with `new Function` once per registered script, then called with a prebuilt context. Update and timer dispatch reuse entries and contexts. See [ScriptRunner](../src/scripts/scriptRunner.ts).
- Custom pipeline stages compile their source when the transformer is constructed. Each invocation receives `input, dt, params, state, api`; stages may mutate shared input and state and return a transform output. The API includes live entity lookup, raycasts, visualization and logging. See [custom transformer](../src/transformers/customCodeTransformer.ts) and [pipeline documentation](feature-transformers.md).
- Consequently, repeated source compilation is not the normal per-frame cost. The relative costs of user arithmetic, host API calls, dispatch, physics and rendering have not been measured in this investigation.

## Options

| Approach | Fit |
| --- | --- |
| Browser JavaScript JIT | Existing semantics and APIs work directly. Engines optimize using runtime feedback and can deoptimize when assumptions change. Performance depends on actual code and data. [V8 on optimization](https://v8.dev/blog/maglev) |
| JavaScript to Wasm through an embedded JS engine | Can run JavaScript in a separate runtime, but integration requires host bindings. Javy embeds a JS runtime; this is not evidence of faster execution than the browser's own JIT. [Javy](https://github.com/bytecodealliance/javy) |
| AssemblyScript or C/C++ to Wasm | Suitable for explicitly typed numerical work. AssemblyScript differs from JavaScript and TypeScript in supported types and semantics. Existing arbitrary scripts cannot simply be passed through its compiler. [AssemblyScript concepts](https://www.assemblyscript.org/concepts.html), [Emscripten](https://emscripten.org/docs/introducing_emscripten/about_emscripten.html) |
| Compile a restricted JS subset to Wasm | Technically feasible with a compiler and explicit supported semantics. Requires validation, diagnostics, fallback and maintenance of the subset. Dynamic objects, closures and host API calls need special handling. [Wasm concepts and imports](https://developer.mozilla.org/en-US/docs/WebAssembly/Guides/Concepts) |

WebAssembly is portable bytecode that the browser compiles for the host CPU. Shipping arbitrary native machine code for direct execution is not a standard browser API. Wasm can call imported JavaScript functions and JavaScript can call Wasm exports. Calls involve argument and result conversion, so crossing the boundary for each small operation may erase a gain. [MDN exported functions](https://developer.mozilla.org/en-US/docs/WebAssembly/Guides/Exported_functions), [V8 Wasm compilation](https://v8.dev/blog/liftoff)

## Proposed experiment

1. Profile representative worlds and isolate custom stage time from physics, rendering and host API time. Include both numerical stages and API-heavy stages.
2. Select a hot, self-contained numerical loop such as a batched vector calculation. Implement equivalent warmed JavaScript and Wasm kernels using typed arrays. Keep host queries and effects in JavaScript.
3. Batch inputs and outputs where possible. Measure end-to-end frame time, per-stage time, warmup, compilation and copying costs across realistic entity counts and target browsers. Compare identical outputs within an explicit numerical tolerance.
4. Only if the gain survives end-to-end measurement, expose an opt-in kernel interface with JavaScript fallback. Preserve stage order, mutable state, error reporting and existing world source. Avoid automatically translating arbitrary scripts until compatibility and benefit are demonstrated.

No performance benchmark or runtime implementation was produced in this research step.

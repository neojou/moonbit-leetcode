// ==UserScript==
// @name         MoonBit ❤️ LeetCode
// @namespace    a23187.cn
// @version      1.1.2-patched
// @description  add support of moonbit language to leetcode
// @author       A23187
// @homepage     https://github.com/A-23187/moonbit-leetcode
// @match        https://leetcode.cn/problems/*
// @match        https://leetcode.com/problems/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=leetcode.cn
// @grant        none
// @license      MIT
// ==/UserScript==

(async function() {
    'use strict';
    async function waitUntil(cond) {
        await new Promise((resolve) => {
            const id = setInterval(() => {
                if (cond()) {
                    clearInterval(id);
                    resolve();
                }
            }, 1000);
        });
    }
    // wait until the `globalThis.monaco` is presented
    await waitUntil(() => globalThis.monaco !== undefined);

    // init `moonpad`, `moon`
    let moonpad;
    let lspWorker;
    let mooncWorkerUrl;
    let onigWasmUrl;
    if (document.getElementById('moonbit-leetcode-crx-loader')) {
        const fetchCrxResource = (path) => new Promise((resolve) => {
            const f = (e) => {
                if (e.data && e.data.type === 'FETCH_CRX_RESOURCE_RESPONSE' && e.data.blob) {
                    window.removeEventListener('message', f);
                    resolve(e.data.blob);
                }
            };
            window.addEventListener('message', f);
            window.postMessage({ type: 'FETCH_CRX_RESOURCE', path }, '*');
        });
        const createObjectUrlFromCrxResource = async (path) => URL.createObjectURL(await fetchCrxResource(path));
        const createWorkerFromCrxResource = async (path) => new Worker(await createObjectUrlFromCrxResource(path));
        const basePath = 'moonpad-monaco';
        moonpad = await import(await createObjectUrlFromCrxResource(`${basePath}/moonpad-monaco.js`));
        lspWorker = await createWorkerFromCrxResource(`${basePath}/lsp-server.js`);
        mooncWorkerUrl = await createObjectUrlFromCrxResource(`${basePath}/moonc-worker.js`);
        onigWasmUrl = await createObjectUrlFromCrxResource(`${basePath}/onig.wasm`);
    } else {
        const createObjectUrlFromCORSUrl = async (url) => await fetch(url).then((resp) => resp.text())
            .then((cnt) => URL.createObjectURL(new Blob([cnt], { type: 'application/javascript' })));
        const createWorkerFromCORSUrl = async (url) => new Worker(await createObjectUrlFromCORSUrl(url));
        const baseUrl = 'https://cdn.jsdelivr.net/gh/A-23187/moonbit-leetcode/moonpad-monaco';
        moonpad = await import(`${baseUrl}/moonpad-monaco.js`);
        lspWorker = await createWorkerFromCORSUrl(`${baseUrl}/lsp-server.js`);
        mooncWorkerUrl = await createObjectUrlFromCORSUrl(`${baseUrl}/moonc-worker.js`);
        onigWasmUrl = `${baseUrl}/onig.wasm`;
    }
    function initMoon() {
        globalThis.moon = globalThis.moon ?? moonpad.init({
            onigWasmUrl,
            lspWorker,
            mooncWorkerFactory: () => new Worker(mooncWorkerUrl),
            codeLensFilter: () => false,
        });
    }
    globalThis.moon = null;
    globalThis.moonpad = moonpad;

    // handle language switching
    const toLanguageId = (function() {
        const languageMap = new Map([['C++', 'cpp'], ['C#', 'csharp'], ['Go', 'golang']]);
        return (languageName) => (
            languageMap.has(languageName) ? languageMap.get(languageName) : languageName.toLowerCase());
    })();

    function getActiveEditor() {
        const editors = globalThis.monaco.editor.getEditors();
        return editors.find((ed) => ed.getDomNode()?.offsetParent !== null) || editors[0];
    }

    function getCurrentLanguageId() {
        return getActiveEditor()?.getModel()?.getLanguageId();
    }

    function getQuestionTitleSlug() {
        return document.location.pathname.split('/')[2];
    }

    async function getQuestion() {
        return (await fetch(`${document.location.origin}/graphql/`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                operationName: 'questionDetail',
                query: `query questionDetail($titleSlug: String!) {
                    question(titleSlug: $titleSlug) {
                        titleSlug questionId questionFrontendId metaData
                    }
                }`,
                variables: {
                    titleSlug: getQuestionTitleSlug(),
                },
            }),
        }).then((resp) => resp.json())).data.question;
    }

    async function getQuestionMetaData() {
        return JSON.parse((await getQuestion()).metaData);
    }

    const parseType = (function() {
        const typeMap = new Map([
            ['void', 'Unit'], ['boolean', 'Bool'], ['integer', 'Int'], ['long', 'Int64'],
            ['float', 'Float'], ['double', 'Double'], ['char', 'Char'], ['character', 'Char'], ['string', 'String'],
        ]);
        const dfs = (type, begin, end) => {
            if (begin >= end) {
                return '';
            }
            if (type.endsWith('[]', end)) {
                return `Array[${dfs(type, begin, end - 2)}]`;
            }
            if (type.startsWith('list<', begin)) {
                return `Array[${dfs(type, begin + 5, end - 1)}]`;
            }
            const t = type.substring(begin, end);
            return typeMap.get(t) ?? t;
        };
        return (type) => dfs(type, 0, type.length);
    })();

    async function generateMoonCodeTemplate() {
        const { name, params, return: { type: returnType } } = await getQuestionMetaData();
        return `pub fn ${name}(${params.map((p) => `${p.name}: ${parseType(p.type)}`).join(', ')}) -> ${parseType(returnType)} {\n}\n`;
    }

    const switchLanguage = (function() {
        const monaco = globalThis.monaco;
        let moonModel = null;
        return async (languageName) => {
            const languageId = toLanguageId(languageName);
            if (languageId !== 'moonbit') return;

            initMoon();
            const questionTitleSlug = getQuestionTitleSlug();
            const template = await generateMoonCodeTemplate();
            const savedCode = localStorage.getItem(questionTitleSlug);
            const initialCode = (savedCode && savedCode.trim().length > 0 && !savedCode.includes('class Solution'))
                ? savedCode
                : template;

            if (!moonModel || moonModel.isDisposed()) {
                moonModel = monaco.editor.createModel(initialCode, 'moonbit');
                moonModel.onDidChangeContent(() => {
                    const val = moonModel.getValue();
                    if (!val.includes('class Solution')) {
                        localStorage.setItem(questionTitleSlug, val);
                    }
                });
            }

            const editors = monaco.editor.getEditors();
            for (const ed of editors) {
                ed.setModel(moonModel);
            }

            setTimeout(() => {
                for (const ed of monaco.editor.getEditors()) {
                    if (ed.getModel() !== moonModel) {
                        ed.setModel(moonModel);
                    }
                    if (moonModel.getValue().includes('class Solution')) {
                        moonModel.setValue(initialCode);
                    }
                }
            }, 50);
        };
    })();

    const handleSelectMoonBit = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
            await switchLanguage('MoonBit');
            const knownLangs = ['C++', 'Java', 'Python3', 'Python', 'JavaScript', 'TypeScript', 'C#', 'C', 'Go', 'Kotlin', 'Swift', 'Rust', 'Ruby', 'PHP', 'Dart', 'Scala', 'Elixir', 'Erlang', 'Racket', 'Cangjie', 'MoonBit'];
            const allBtns = Array.from(document.querySelectorAll('button'));
            const langBtn = allBtns.find((btn) => {
                const txt = btn.innerText?.trim();
                return knownLangs.includes(txt) && btn.querySelector('svg');
            });

            if (langBtn) {
                const labelEl = Array.from(langBtn.querySelectorAll('*')).find(
                    (el) => el.children.length === 0 && knownLangs.includes(el.textContent.trim())
                );
                if (labelEl) {
                    labelEl.textContent = 'MoonBit';
                } else {
                    for (const node of langBtn.childNodes) {
                        if (node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0) {
                            node.textContent = 'MoonBit';
                            break;
                        }
                    }
                }
            }
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        } catch (err) {
            console.error('[MoonBit] Switch failed:', err);
        }
    };

    // observe document.body for the language selection dropdown to be added
    const mutationObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
            const addedNode = m.addedNodes?.item(0);
            const text = addedNode?.innerText || '';
            if (m.type !== 'childList' || !(text.includes('C++') && text.includes('Racket'))) {
                continue;
            }
            if (addedNode.querySelector('[data-moonbit-item]')) continue;

            const allElements = Array.from(addedNode.querySelectorAll('*'));
            const erlangEl = allElements.find((el) => el.children.length === 0 && el.textContent.trim() === 'Erlang');
            const racketEl = allElements.find((el) => el.children.length === 0 && el.textContent.trim() === 'Racket');
            if (!erlangEl || !racketEl) continue;

            let itemRow = racketEl;
            while (itemRow.parentElement && !itemRow.parentElement.contains(erlangEl)) {
                itemRow = itemRow.parentElement;
            }
            const colContainer = itemRow.parentElement;
            if (!colContainer) continue;

            const moonItem = itemRow.cloneNode(true);
            moonItem.setAttribute('data-moonbit-item', 'true');

            const moonTextEl = Array.from(moonItem.querySelectorAll('*')).find(
                (el) => el.children.length === 0 && el.textContent.trim() === 'Racket'
            );
            if (moonTextEl) moonTextEl.textContent = 'MoonBit';

            const isMoon = getCurrentLanguageId() === 'moonbit';
            const setCheckIcon = (rowEl, checked) => {
                const svg = rowEl.querySelector('svg');
                if (!svg) return;
                svg.classList.toggle('visible', checked);
                svg.classList.toggle('invisible', !checked);
                svg.classList.toggle('opacity-100', checked);
                svg.classList.toggle('opacity-0', !checked);
                svg.style.visibility = checked ? 'visible' : 'hidden';
                svg.style.opacity = checked ? '1' : '0';
            };

            if (isMoon) {
                const knownLangs = ['C++', 'Java', 'Python3', 'Python', 'JavaScript', 'TypeScript', 'C#', 'C', 'Go', 'Kotlin', 'Swift', 'Rust', 'Ruby', 'PHP', 'Dart', 'Scala', 'Elixir', 'Erlang', 'Racket', 'Cangjie'];
                Array.from(addedNode.querySelectorAll('div')).forEach((el) => {
                    if (knownLangs.includes(el.innerText?.trim())) {
                        setCheckIcon(el, false);
                    }
                });
            }
            setCheckIcon(moonItem, isMoon);

            moonItem.style.cursor = 'pointer';
            moonItem.addEventListener('click', handleSelectMoonBit, true);

            colContainer.appendChild(moonItem);
            break;
        }
    });
    mutationObserver.observe(document.body, { childList: true });

    // observe for the "Reset to default code" dialog to be added
    waitUntil(() => {
        const topRightBtnsDiv = document.querySelector('#editor > div:nth-child(1) > div:last-child');
        if (topRightBtnsDiv === null) {
            return false;
        }
        const resetObserver = new MutationObserver((mutations) => {
            if (getCurrentLanguageId() !== 'moonbit') {
                return;
            }
            for (const m of mutations) {
                const p = /您将放弃所有更改并初始化代码！|Your current code will be discarded and reset to the default code!/;
                if (m.type !== 'childList' || !m.addedNodes?.item(0)?.innerText?.match(p)) {
                    continue;
                }
                const confirmBtn = m.addedNodes[0].querySelectorAll('button')[1];
                if (confirmBtn) {
                    confirmBtn.onclick = async () => {
                        getActiveEditor()?.getModel()?.setValue(await generateMoonCodeTemplate());
                    };
                }
                break;
            }
        });
        resetObserver.observe(topRightBtnsDiv, { childList: true });
        return true;
    });

    // compile
    async function compile(commentSource = false) {
        const editor = getActiveEditor();
        const { name } = await getQuestionMetaData();
        const result = await globalThis.moon.compile({
            libInputs: [[`${name}.mbt`, editor.getValue()]],
            isMain: false,
            exportedFunctions: [name],
        });
        if (result.kind === 'success') {
            return `${commentSource && editor.getValue().trim().replace(/^/gm, '// ') || ''}\n${
                new TextDecoder().decode(result.js)
                    .replace(/export\s*\{\s*([^\s]+)\s+as\s+([^\s]+)\s*\}/g, 'const $2 = $1;')}`;
        } else if (result.kind === 'error') {
            throw new Error(result.diagnostics.map((d) => `${name}.mbt:${d.loc.start.line} ${d.message}\n    ${
                editor.getModel().getValueInRange({
                    startLineNumber: d.loc.start.line,
                    startColumn: d.loc.start.col,
                    endLineNumber: d.loc.end.line,
                    endColumn: d.loc.end.col,
                })}`).join('\n\n'));
        }
        return null;
    }

    // run and submit
    globalThis._fetch = globalThis.fetch;
    globalThis.fetch = async (resource, options) => {
        // pre hook
        if (typeof resource === 'string' && (resource.endsWith('interpret_solution/') ||
             resource.endsWith('submit/')) && getCurrentLanguageId() === 'moonbit') {
            const body = JSON.parse(options.body);
            body.lang = 'javascript';
            body.typed_code = await compile(true)
                .catch((e) => `throw'MOON_ERR_BEGIN\\n'+${JSON.stringify(e.message)}+'\\nMOON_ERR_END'`);
            options.body = JSON.stringify(body);
        }
        const r = globalThis._fetch(resource, options);
        // post hook
        if (typeof resource === 'string' && resource.match(/^\/submissions\/detail\/[^/]+\/check\/$/)) {
            const checkResult = await r.then((resp) => resp.clone().json());
            const { full_runtime_error: fullRuntimeError = '' } = checkResult;
            const [_, moonError = null] = fullRuntimeError.match(/MOON_ERR_BEGIN\n([\s\S]+)\nMOON_ERR_END/) ?? [];
            if (_ && moonError) {
                checkResult.full_runtime_error = moonError;
                return Response.json(checkResult);
            }
            return r;
        }
        return r;
    };
})();

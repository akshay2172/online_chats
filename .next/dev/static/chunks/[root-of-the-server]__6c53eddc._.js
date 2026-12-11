(globalThis.TURBOPACK || (globalThis.TURBOPACK = [])).push([typeof document === "object" ? document.currentScript : undefined,
"[turbopack]/browser/dev/hmr-client/hmr-client.ts [client] (ecmascript)", ((__turbopack_context__) => {
"use strict";

/// <reference path="../../../shared/runtime-types.d.ts" />
/// <reference path="../../runtime/base/dev-globals.d.ts" />
/// <reference path="../../runtime/base/dev-protocol.d.ts" />
/// <reference path="../../runtime/base/dev-extensions.ts" />
__turbopack_context__.s([
    "connect",
    ()=>connect,
    "setHooks",
    ()=>setHooks,
    "subscribeToUpdate",
    ()=>subscribeToUpdate
]);
function connect({ addMessageListener, sendMessage, onUpdateError = console.error }) {
    addMessageListener((msg)=>{
        switch(msg.type){
            case 'turbopack-connected':
                handleSocketConnected(sendMessage);
                break;
            default:
                try {
                    if (Array.isArray(msg.data)) {
                        for(let i = 0; i < msg.data.length; i++){
                            handleSocketMessage(msg.data[i]);
                        }
                    } else {
                        handleSocketMessage(msg.data);
                    }
                    applyAggregatedUpdates();
                } catch (e) {
                    console.warn('[Fast Refresh] performing full reload\n\n' + "Fast Refresh will perform a full reload when you edit a file that's imported by modules outside of the React rendering tree.\n" + 'You might have a file which exports a React component but also exports a value that is imported by a non-React component file.\n' + 'Consider migrating the non-React component export to a separate file and importing it into both files.\n\n' + 'It is also possible the parent component of the component you edited is a class component, which disables Fast Refresh.\n' + 'Fast Refresh requires at least one parent function component in your React tree.');
                    onUpdateError(e);
                    location.reload();
                }
                break;
        }
    });
    const queued = globalThis.TURBOPACK_CHUNK_UPDATE_LISTENERS;
    if (queued != null && !Array.isArray(queued)) {
        throw new Error('A separate HMR handler was already registered');
    }
    globalThis.TURBOPACK_CHUNK_UPDATE_LISTENERS = {
        push: ([chunkPath, callback])=>{
            subscribeToChunkUpdate(chunkPath, sendMessage, callback);
        }
    };
    if (Array.isArray(queued)) {
        for (const [chunkPath, callback] of queued){
            subscribeToChunkUpdate(chunkPath, sendMessage, callback);
        }
    }
}
const updateCallbackSets = new Map();
function sendJSON(sendMessage, message) {
    sendMessage(JSON.stringify(message));
}
function resourceKey(resource) {
    return JSON.stringify({
        path: resource.path,
        headers: resource.headers || null
    });
}
function subscribeToUpdates(sendMessage, resource) {
    sendJSON(sendMessage, {
        type: 'turbopack-subscribe',
        ...resource
    });
    return ()=>{
        sendJSON(sendMessage, {
            type: 'turbopack-unsubscribe',
            ...resource
        });
    };
}
function handleSocketConnected(sendMessage) {
    for (const key of updateCallbackSets.keys()){
        subscribeToUpdates(sendMessage, JSON.parse(key));
    }
}
// we aggregate all pending updates until the issues are resolved
const chunkListsWithPendingUpdates = new Map();
function aggregateUpdates(msg) {
    const key = resourceKey(msg.resource);
    let aggregated = chunkListsWithPendingUpdates.get(key);
    if (aggregated) {
        aggregated.instruction = mergeChunkListUpdates(aggregated.instruction, msg.instruction);
    } else {
        chunkListsWithPendingUpdates.set(key, msg);
    }
}
function applyAggregatedUpdates() {
    if (chunkListsWithPendingUpdates.size === 0) return;
    hooks.beforeRefresh();
    for (const msg of chunkListsWithPendingUpdates.values()){
        triggerUpdate(msg);
    }
    chunkListsWithPendingUpdates.clear();
    finalizeUpdate();
}
function mergeChunkListUpdates(updateA, updateB) {
    let chunks;
    if (updateA.chunks != null) {
        if (updateB.chunks == null) {
            chunks = updateA.chunks;
        } else {
            chunks = mergeChunkListChunks(updateA.chunks, updateB.chunks);
        }
    } else if (updateB.chunks != null) {
        chunks = updateB.chunks;
    }
    let merged;
    if (updateA.merged != null) {
        if (updateB.merged == null) {
            merged = updateA.merged;
        } else {
            // Since `merged` is an array of updates, we need to merge them all into
            // one, consistent update.
            // Since there can only be `EcmascriptMergeUpdates` in the array, there is
            // no need to key on the `type` field.
            let update = updateA.merged[0];
            for(let i = 1; i < updateA.merged.length; i++){
                update = mergeChunkListEcmascriptMergedUpdates(update, updateA.merged[i]);
            }
            for(let i = 0; i < updateB.merged.length; i++){
                update = mergeChunkListEcmascriptMergedUpdates(update, updateB.merged[i]);
            }
            merged = [
                update
            ];
        }
    } else if (updateB.merged != null) {
        merged = updateB.merged;
    }
    return {
        type: 'ChunkListUpdate',
        chunks,
        merged
    };
}
function mergeChunkListChunks(chunksA, chunksB) {
    const chunks = {};
    for (const [chunkPath, chunkUpdateA] of Object.entries(chunksA)){
        const chunkUpdateB = chunksB[chunkPath];
        if (chunkUpdateB != null) {
            const mergedUpdate = mergeChunkUpdates(chunkUpdateA, chunkUpdateB);
            if (mergedUpdate != null) {
                chunks[chunkPath] = mergedUpdate;
            }
        } else {
            chunks[chunkPath] = chunkUpdateA;
        }
    }
    for (const [chunkPath, chunkUpdateB] of Object.entries(chunksB)){
        if (chunks[chunkPath] == null) {
            chunks[chunkPath] = chunkUpdateB;
        }
    }
    return chunks;
}
function mergeChunkUpdates(updateA, updateB) {
    if (updateA.type === 'added' && updateB.type === 'deleted' || updateA.type === 'deleted' && updateB.type === 'added') {
        return undefined;
    }
    if (updateA.type === 'partial') {
        invariant(updateA.instruction, 'Partial updates are unsupported');
    }
    if (updateB.type === 'partial') {
        invariant(updateB.instruction, 'Partial updates are unsupported');
    }
    return undefined;
}
function mergeChunkListEcmascriptMergedUpdates(mergedA, mergedB) {
    const entries = mergeEcmascriptChunkEntries(mergedA.entries, mergedB.entries);
    const chunks = mergeEcmascriptChunksUpdates(mergedA.chunks, mergedB.chunks);
    return {
        type: 'EcmascriptMergedUpdate',
        entries,
        chunks
    };
}
function mergeEcmascriptChunkEntries(entriesA, entriesB) {
    return {
        ...entriesA,
        ...entriesB
    };
}
function mergeEcmascriptChunksUpdates(chunksA, chunksB) {
    if (chunksA == null) {
        return chunksB;
    }
    if (chunksB == null) {
        return chunksA;
    }
    const chunks = {};
    for (const [chunkPath, chunkUpdateA] of Object.entries(chunksA)){
        const chunkUpdateB = chunksB[chunkPath];
        if (chunkUpdateB != null) {
            const mergedUpdate = mergeEcmascriptChunkUpdates(chunkUpdateA, chunkUpdateB);
            if (mergedUpdate != null) {
                chunks[chunkPath] = mergedUpdate;
            }
        } else {
            chunks[chunkPath] = chunkUpdateA;
        }
    }
    for (const [chunkPath, chunkUpdateB] of Object.entries(chunksB)){
        if (chunks[chunkPath] == null) {
            chunks[chunkPath] = chunkUpdateB;
        }
    }
    if (Object.keys(chunks).length === 0) {
        return undefined;
    }
    return chunks;
}
function mergeEcmascriptChunkUpdates(updateA, updateB) {
    if (updateA.type === 'added' && updateB.type === 'deleted') {
        // These two completely cancel each other out.
        return undefined;
    }
    if (updateA.type === 'deleted' && updateB.type === 'added') {
        const added = [];
        const deleted = [];
        const deletedModules = new Set(updateA.modules ?? []);
        const addedModules = new Set(updateB.modules ?? []);
        for (const moduleId of addedModules){
            if (!deletedModules.has(moduleId)) {
                added.push(moduleId);
            }
        }
        for (const moduleId of deletedModules){
            if (!addedModules.has(moduleId)) {
                deleted.push(moduleId);
            }
        }
        if (added.length === 0 && deleted.length === 0) {
            return undefined;
        }
        return {
            type: 'partial',
            added,
            deleted
        };
    }
    if (updateA.type === 'partial' && updateB.type === 'partial') {
        const added = new Set([
            ...updateA.added ?? [],
            ...updateB.added ?? []
        ]);
        const deleted = new Set([
            ...updateA.deleted ?? [],
            ...updateB.deleted ?? []
        ]);
        if (updateB.added != null) {
            for (const moduleId of updateB.added){
                deleted.delete(moduleId);
            }
        }
        if (updateB.deleted != null) {
            for (const moduleId of updateB.deleted){
                added.delete(moduleId);
            }
        }
        return {
            type: 'partial',
            added: [
                ...added
            ],
            deleted: [
                ...deleted
            ]
        };
    }
    if (updateA.type === 'added' && updateB.type === 'partial') {
        const modules = new Set([
            ...updateA.modules ?? [],
            ...updateB.added ?? []
        ]);
        for (const moduleId of updateB.deleted ?? []){
            modules.delete(moduleId);
        }
        return {
            type: 'added',
            modules: [
                ...modules
            ]
        };
    }
    if (updateA.type === 'partial' && updateB.type === 'deleted') {
        // We could eagerly return `updateB` here, but this would potentially be
        // incorrect if `updateA` has added modules.
        const modules = new Set(updateB.modules ?? []);
        if (updateA.added != null) {
            for (const moduleId of updateA.added){
                modules.delete(moduleId);
            }
        }
        return {
            type: 'deleted',
            modules: [
                ...modules
            ]
        };
    }
    // Any other update combination is invalid.
    return undefined;
}
function invariant(_, message) {
    throw new Error(`Invariant: ${message}`);
}
const CRITICAL = [
    'bug',
    'error',
    'fatal'
];
function compareByList(list, a, b) {
    const aI = list.indexOf(a) + 1 || list.length;
    const bI = list.indexOf(b) + 1 || list.length;
    return aI - bI;
}
const chunksWithIssues = new Map();
function emitIssues() {
    const issues = [];
    const deduplicationSet = new Set();
    for (const [_, chunkIssues] of chunksWithIssues){
        for (const chunkIssue of chunkIssues){
            if (deduplicationSet.has(chunkIssue.formatted)) continue;
            issues.push(chunkIssue);
            deduplicationSet.add(chunkIssue.formatted);
        }
    }
    sortIssues(issues);
    hooks.issues(issues);
}
function handleIssues(msg) {
    const key = resourceKey(msg.resource);
    let hasCriticalIssues = false;
    for (const issue of msg.issues){
        if (CRITICAL.includes(issue.severity)) {
            hasCriticalIssues = true;
        }
    }
    if (msg.issues.length > 0) {
        chunksWithIssues.set(key, msg.issues);
    } else if (chunksWithIssues.has(key)) {
        chunksWithIssues.delete(key);
    }
    emitIssues();
    return hasCriticalIssues;
}
const SEVERITY_ORDER = [
    'bug',
    'fatal',
    'error',
    'warning',
    'info',
    'log'
];
const CATEGORY_ORDER = [
    'parse',
    'resolve',
    'code generation',
    'rendering',
    'typescript',
    'other'
];
function sortIssues(issues) {
    issues.sort((a, b)=>{
        const first = compareByList(SEVERITY_ORDER, a.severity, b.severity);
        if (first !== 0) return first;
        return compareByList(CATEGORY_ORDER, a.category, b.category);
    });
}
const hooks = {
    beforeRefresh: ()=>{},
    refresh: ()=>{},
    buildOk: ()=>{},
    issues: (_issues)=>{}
};
function setHooks(newHooks) {
    Object.assign(hooks, newHooks);
}
function handleSocketMessage(msg) {
    sortIssues(msg.issues);
    handleIssues(msg);
    switch(msg.type){
        case 'issues':
            break;
        case 'partial':
            // aggregate updates
            aggregateUpdates(msg);
            break;
        default:
            // run single update
            const runHooks = chunkListsWithPendingUpdates.size === 0;
            if (runHooks) hooks.beforeRefresh();
            triggerUpdate(msg);
            if (runHooks) finalizeUpdate();
            break;
    }
}
function finalizeUpdate() {
    hooks.refresh();
    hooks.buildOk();
    // This is used by the Next.js integration test suite to notify it when HMR
    // updates have been completed.
    // TODO: Only run this in test environments (gate by `process.env.__NEXT_TEST_MODE`)
    if (globalThis.__NEXT_HMR_CB) {
        globalThis.__NEXT_HMR_CB();
        globalThis.__NEXT_HMR_CB = null;
    }
}
function subscribeToChunkUpdate(chunkListPath, sendMessage, callback) {
    return subscribeToUpdate({
        path: chunkListPath
    }, sendMessage, callback);
}
function subscribeToUpdate(resource, sendMessage, callback) {
    const key = resourceKey(resource);
    let callbackSet;
    const existingCallbackSet = updateCallbackSets.get(key);
    if (!existingCallbackSet) {
        callbackSet = {
            callbacks: new Set([
                callback
            ]),
            unsubscribe: subscribeToUpdates(sendMessage, resource)
        };
        updateCallbackSets.set(key, callbackSet);
    } else {
        existingCallbackSet.callbacks.add(callback);
        callbackSet = existingCallbackSet;
    }
    return ()=>{
        callbackSet.callbacks.delete(callback);
        if (callbackSet.callbacks.size === 0) {
            callbackSet.unsubscribe();
            updateCallbackSets.delete(key);
        }
    };
}
function triggerUpdate(msg) {
    const key = resourceKey(msg.resource);
    const callbackSet = updateCallbackSets.get(key);
    if (!callbackSet) {
        return;
    }
    for (const callback of callbackSet.callbacks){
        callback(msg);
    }
    if (msg.type === 'notFound') {
        // This indicates that the resource which we subscribed to either does not exist or
        // has been deleted. In either case, we should clear all update callbacks, so if a
        // new subscription is created for the same resource, it will send a new "subscribe"
        // message to the server.
        // No need to send an "unsubscribe" message to the server, it will have already
        // dropped the update stream before sending the "notFound" message.
        updateCallbackSets.delete(key);
    }
}
}),
"[project]/utils/language-region.ts [client] (ecmascript)", ((__turbopack_context__) => {
"use strict";

__turbopack_context__.s([
    "DEFAULT_LANGUAGE_REGION_PREFERENCES",
    ()=>DEFAULT_LANGUAGE_REGION_PREFERENCES,
    "LANGUAGE_OPTIONS",
    ()=>LANGUAGE_OPTIONS,
    "LANGUAGE_REGION_STORAGE_KEY",
    ()=>LANGUAGE_REGION_STORAGE_KEY,
    "TIME_ZONE_OPTIONS",
    ()=>TIME_ZONE_OPTIONS,
    "formatDate",
    ()=>formatDate,
    "formatDateSeparator",
    ()=>formatDateSeparator,
    "formatDateTime",
    ()=>formatDateTime,
    "formatRelativeTimestamp",
    ()=>formatRelativeTimestamp,
    "formatTime",
    ()=>formatTime,
    "formatTimeAgo",
    ()=>formatTimeAgo,
    "normalizeLanguageRegionPreferences",
    ()=>normalizeLanguageRegionPreferences,
    "translate",
    ()=>translate
]);
const LANGUAGE_REGION_STORAGE_KEY = 'languageRegionPreferences';
const DEFAULT_LANGUAGE_REGION_PREFERENCES = {
    language: 'en',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
    timeZoneMode: 'automatic',
    manualTimeZone: 'UTC'
};
const LANGUAGE_OPTIONS = [
    {
        value: 'en',
        label: 'English'
    },
    {
        value: 'es',
        label: 'Español'
    },
    {
        value: 'fr',
        label: 'Français'
    },
    {
        value: 'de',
        label: 'Deutsch'
    },
    {
        value: 'hi',
        label: 'हिन्दी'
    },
    {
        value: 'ar',
        label: 'العربية'
    },
    {
        value: 'zh',
        label: '中文'
    },
    {
        value: 'ja',
        label: '日本語'
    }
];
const normalizeLanguageRegionPreferences = (value)=>{
    if (!value || typeof value !== 'object') return DEFAULT_LANGUAGE_REGION_PREFERENCES;
    const candidate = value;
    const language = LANGUAGE_OPTIONS.find((option)=>option.value === candidate.language)?.value || DEFAULT_LANGUAGE_REGION_PREFERENCES.language;
    const dateFormat = candidate.dateFormat === 'MM/DD/YYYY' ? 'MM/DD/YYYY' : 'DD/MM/YYYY';
    const timeFormat = candidate.timeFormat === '24h' ? '24h' : '12h';
    const timeZoneMode = candidate.timeZoneMode === 'manual' ? 'manual' : 'automatic';
    const manualTimeZone = TIME_ZONE_OPTIONS.find((timeZone)=>timeZone === candidate.manualTimeZone) || DEFAULT_LANGUAGE_REGION_PREFERENCES.manualTimeZone;
    return {
        language,
        dateFormat,
        timeFormat,
        timeZoneMode,
        manualTimeZone
    };
};
const TIME_ZONE_OPTIONS = [
    'UTC',
    'Africa/Cairo',
    'Africa/Johannesburg',
    'America/Los_Angeles',
    'America/Denver',
    'America/Chicago',
    'America/New_York',
    'America/Sao_Paulo',
    'Asia/Dhaka',
    'Asia/Dubai',
    'Asia/Kathmandu',
    'Asia/Kolkata',
    'Asia/Singapore',
    'Asia/Shanghai',
    'Asia/Tokyo',
    'Australia/Sydney',
    'Europe/Berlin',
    'Europe/London',
    'Europe/Paris',
    'Pacific/Auckland'
];
const translations = {
    es: {
        Profile: 'Perfil',
        Friends: 'Amigos',
        'Site Users': 'Usuarios del sitio',
        Notifications: 'Notificaciones',
        'Direct Messages': 'Mensajes directos',
        Rooms: 'Salas',
        Settings: 'Configuración',
        'Media & Files': 'Archivos y medios',
        'Pinned Messages': 'Mensajes fijados',
        'Help / FAQ': 'Ayuda / preguntas frecuentes',
        'Report a Problem': 'Informar de un problema',
        'Terms & Privacy Policy': 'Términos y privacidad',
        About: 'Acerca de',
        Logout: 'Cerrar sesión',
        'Account Settings': 'Configuración de la cuenta',
        Privacy: 'Privacidad',
        'Notification Preferences': 'Preferencias de notificación',
        Appearance: 'Apariencia',
        'Language & Region': 'Idioma y región',
        'Back to Settings': 'Volver a configuración',
        Language: 'Idioma',
        'Date Format': 'Formato de fecha',
        'Time Format': 'Formato de hora',
        'Time Zone': 'Zona horaria',
        Automatic: 'Automática',
        Manual: 'Manual',
        '12-hour': '12 horas',
        '24-hour': '24 horas',
        'Select time zone': 'Seleccionar zona horaria',
        'Language changes apply to the interface only. Messages from other users remain as written.': 'El idioma solo cambia la interfaz. Los mensajes de otros usuarios se mantienen tal como fueron escritos.',
        Today: 'Hoy',
        Yesterday: 'Ayer',
        now: 'ahora',
        Online: 'En línea',
        Offline: 'Desconectado',
        'New Messages': 'Mensajes nuevos',
        Expires: 'Caduca',
        'Last seen': 'Última vez visto',
        'Search users...': 'Buscar usuarios...',
        'Search blocked users...': 'Buscar usuarios bloqueados...',
        'No messages yet': 'Todavía no hay mensajes',
        'No friends yet': 'Todavía no hay amigos',
        'Show link previews': 'Mostrar vistas previas de enlaces',
        'Show timestamps': 'Mostrar horas',
        'Auto-play GIFs': 'Reproducir GIF automáticamente',
        'Compact mode': 'Modo compacto',
        'Dark Mode': 'Modo oscuro',
        'Light Mode': 'Modo claro',
        'pinned messages': 'mensajes fijados',
        'Message options': 'Opciones del mensaje',
        'More reactions': 'Más reacciones',
        Reply: 'Responder',
        'Copy text': 'Copiar texto',
        Forward: 'Reenviar',
        Mention: 'Mencionar',
        Edit: 'Editar',
        Unpin: 'Desfijar',
        Pin: 'Fijar',
        Report: 'Reportar',
        Delete: 'Eliminar',
        'Recording...': 'Grabando...',
        'Uploading...': 'Subiendo...',
        'Search GIFs...': 'Buscar GIFs...',
        Stickers: 'Stickers',
        'More options': 'Más opciones',
        Connecting: 'Conectando...',
        'Type a message... (@mention users)': 'Escribe un mensaje... (@mencionar usuarios)',
        'Add emoji': 'Añadir emoji',
        'Record voice message': 'Grabar mensaje de voz',
        'Sign in to sync these settings across devices.': 'Inicia sesión para sincronizar esta configuración entre dispositivos.',
        'Connecting...': 'Conectando...'
    },
    fr: {
        Profile: 'Profil',
        Friends: 'Amis',
        'Site Users': 'Utilisateurs du site',
        Notifications: 'Notifications',
        'Direct Messages': 'Messages directs',
        Rooms: 'Salons',
        Settings: 'Paramètres',
        'Media & Files': 'Médias et fichiers',
        'Pinned Messages': 'Messages épinglés',
        'Help / FAQ': 'Aide / FAQ',
        'Report a Problem': 'Signaler un problème',
        'Terms & Privacy Policy': 'Conditions et confidentialité',
        About: 'À propos',
        Logout: 'Déconnexion',
        'Account Settings': 'Paramètres du compte',
        Privacy: 'Confidentialité',
        'Notification Preferences': 'Préférences de notification',
        Appearance: 'Apparence',
        'Language & Region': 'Langue et région',
        'Back to Settings': 'Retour aux paramètres',
        Language: 'Langue',
        'Date Format': 'Format de date',
        'Time Format': 'Format de l’heure',
        'Time Zone': 'Fuseau horaire',
        Automatic: 'Automatique',
        Manual: 'Manuel',
        '12-hour': '12 heures',
        '24-hour': '24 heures',
        'Select time zone': 'Choisir un fuseau horaire',
        'Language changes apply to the interface only. Messages from other users remain as written.': 'La langue ne change que l’interface. Les messages des autres utilisateurs restent tels qu’ils ont été écrits.',
        Today: 'Aujourd’hui',
        Yesterday: 'Hier',
        now: 'maintenant',
        Online: 'En ligne',
        Offline: 'Hors ligne',
        'New Messages': 'Nouveaux messages',
        Expires: 'Expire',
        'Last seen': 'Vu pour la dernière fois',
        'Search users...': 'Rechercher des utilisateurs...',
        'Search blocked users...': 'Rechercher des utilisateurs bloqués...',
        'No messages yet': 'Aucun message pour le moment',
        'No friends yet': 'Aucun ami pour le moment',
        'Show link previews': 'Afficher les aperçus des liens',
        'Show timestamps': 'Afficher les heures',
        'Auto-play GIFs': 'Lire les GIF automatiquement',
        'Compact mode': 'Mode compact',
        'Dark Mode': 'Mode sombre',
        'Light Mode': 'Mode clair',
        'pinned messages': 'messages épinglés',
        'Message options': 'Options du message',
        'More reactions': 'Plus de réactions',
        Reply: 'Répondre',
        'Copy text': 'Copier le texte',
        Forward: 'Transférer',
        Mention: 'Mentionner',
        Edit: 'Modifier',
        Unpin: 'Désépingler',
        Pin: 'Épingler',
        Report: 'Signaler',
        Delete: 'Supprimer',
        'Recording...': 'Enregistrement...',
        'Uploading...': 'Téléversement...',
        'Search GIFs...': 'Rechercher des GIF...',
        Stickers: 'Autocollants',
        'More options': 'Plus d’options',
        'Connecting...': 'Connexion...',
        'Type a message... (@mention users)': 'Écrire un message... (@mentionner des utilisateurs)',
        'Add emoji': 'Ajouter un emoji',
        'Record voice message': 'Enregistrer un message vocal',
        'Sign in to sync these settings across devices.': 'Connectez-vous pour synchroniser ces paramètres entre vos appareils.'
    },
    de: {
        Profile: 'Profil',
        Friends: 'Freunde',
        'Site Users': 'Nutzer der Website',
        Notifications: 'Benachrichtigungen',
        'Direct Messages': 'Direktnachrichten',
        Rooms: 'Räume',
        Settings: 'Einstellungen',
        'Media & Files': 'Medien und Dateien',
        'Pinned Messages': 'Angepinnte Nachrichten',
        'Help / FAQ': 'Hilfe / FAQ',
        'Report a Problem': 'Problem melden',
        'Terms & Privacy Policy': 'Nutzungsbedingungen und Datenschutz',
        About: 'Über',
        Logout: 'Abmelden',
        'Account Settings': 'Kontoeinstellungen',
        Privacy: 'Datenschutz',
        'Notification Preferences': 'Benachrichtigungseinstellungen',
        Appearance: 'Darstellung',
        'Language & Region': 'Sprache und Region',
        'Back to Settings': 'Zurück zu den Einstellungen',
        Language: 'Sprache',
        'Date Format': 'Datumsformat',
        'Time Format': 'Zeitformat',
        'Time Zone': 'Zeitzone',
        Automatic: 'Automatisch',
        Manual: 'Manuell',
        '12-hour': '12 Stunden',
        '24-hour': '24 Stunden',
        'Select time zone': 'Zeitzone auswählen',
        'Language changes apply to the interface only. Messages from other users remain as written.': 'Die Sprache ändert nur die Benutzeroberfläche. Nachrichten anderer bleiben unverändert.',
        Today: 'Heute',
        Yesterday: 'Gestern',
        now: 'jetzt',
        Online: 'Online',
        Offline: 'Offline',
        'New Messages': 'Neue Nachrichten',
        Expires: 'Läuft ab',
        'Last seen': 'Zuletzt gesehen',
        'Search users...': 'Nutzer suchen...',
        'Search blocked users...': 'Blockierte Nutzer suchen...',
        'No messages yet': 'Noch keine Nachrichten',
        'No friends yet': 'Noch keine Freunde',
        'Show link previews': 'Linkvorschauen anzeigen',
        'Show timestamps': 'Zeitstempel anzeigen',
        'Auto-play GIFs': 'GIFs automatisch abspielen',
        'Compact mode': 'Kompaktmodus',
        'Dark Mode': 'Dunkelmodus',
        'Light Mode': 'Hellmodus',
        'pinned messages': 'angepinnte Nachrichten',
        'Message options': 'Nachrichtenoptionen',
        'More reactions': 'Weitere Reaktionen',
        Reply: 'Antworten',
        'Copy text': 'Text kopieren',
        Forward: 'Weiterleiten',
        Mention: 'Erwähnen',
        Edit: 'Bearbeiten',
        Unpin: 'Lösen',
        Pin: 'Anpinnen',
        Report: 'Melden',
        Delete: 'Löschen',
        'Recording...': 'Aufnahme läuft...',
        'Uploading...': 'Wird hochgeladen...',
        'Search GIFs...': 'GIFs suchen...',
        Stickers: 'Sticker',
        'More options': 'Weitere Optionen',
        'Connecting...': 'Verbindung wird hergestellt...',
        'Type a message... (@mention users)': 'Nachricht eingeben... (@Nutzer erwähnen)',
        'Add emoji': 'Emoji hinzufügen',
        'Record voice message': 'Sprachnachricht aufnehmen',
        'Sign in to sync these settings across devices.': 'Melde dich an, um diese Einstellungen geräteübergreifend zu synchronisieren.'
    },
    hi: {
        Profile: 'प्रोफ़ाइल',
        Friends: 'मित्र',
        'Site Users': 'साइट उपयोगकर्ता',
        Notifications: 'सूचनाएँ',
        'Direct Messages': 'सीधे संदेश',
        Rooms: 'रूम',
        Settings: 'सेटिंग्स',
        'Media & Files': 'मीडिया और फ़ाइलें',
        'Pinned Messages': 'पिन किए गए संदेश',
        'Help / FAQ': 'सहायता / FAQ',
        'Report a Problem': 'समस्या की रिपोर्ट करें',
        'Terms & Privacy Policy': 'नियम और गोपनीयता नीति',
        About: 'जानकारी',
        Logout: 'लॉग आउट',
        'Account Settings': 'खाता सेटिंग्स',
        Privacy: 'गोपनीयता',
        'Notification Preferences': 'सूचना प्राथमिकताएँ',
        Appearance: 'दिखावट',
        'Language & Region': 'भाषा और क्षेत्र',
        'Back to Settings': 'सेटिंग्स पर वापस जाएँ',
        Language: 'भाषा',
        'Date Format': 'तारीख़ का प्रारूप',
        'Time Format': 'समय का प्रारूप',
        'Time Zone': 'समय क्षेत्र',
        Automatic: 'स्वचालित',
        Manual: 'मैन्युअल',
        '12-hour': '12 घंटे',
        '24-hour': '24 घंटे',
        'Select time zone': 'समय क्षेत्र चुनें',
        'Language changes apply to the interface only. Messages from other users remain as written.': 'भाषा केवल इंटरफ़ेस को बदलती है। अन्य उपयोगकर्ताओं के संदेश वैसे ही रहेंगे जैसे उन्होंने लिखे हैं।',
        Today: 'आज',
        Yesterday: 'कल',
        now: 'अभी',
        Online: 'ऑनलाइन',
        Offline: 'ऑफ़लाइन',
        'New Messages': 'नए संदेश',
        Expires: 'समाप्ति',
        'Last seen': 'पिछली बार देखा गया',
        'Search users...': 'उपयोगकर्ता खोजें...',
        'Search blocked users...': 'ब्लॉक किए गए उपयोगकर्ता खोजें...',
        'No messages yet': 'अभी कोई संदेश नहीं',
        'No friends yet': 'अभी कोई मित्र नहीं',
        'Show link previews': 'लिंक पूर्वावलोकन दिखाएँ',
        'Show timestamps': 'समय दिखाएँ',
        'Auto-play GIFs': 'GIF अपने-आप चलाएँ',
        'Compact mode': 'कॉम्पैक्ट मोड',
        'Dark Mode': 'डार्क मोड',
        'Light Mode': 'लाइट मोड',
        'pinned messages': 'पिन किए गए संदेश',
        'Message options': 'संदेश विकल्प',
        'More reactions': 'और प्रतिक्रियाएँ',
        Reply: 'जवाब दें',
        'Copy text': 'टेक्स्ट कॉपी करें',
        Forward: 'आगे भेजें',
        Mention: 'उल्लेख करें',
        Edit: 'संपादित करें',
        Unpin: 'अनपिन करें',
        Pin: 'पिन करें',
        Report: 'रिपोर्ट करें',
        Delete: 'हटाएँ',
        'Recording...': 'रिकॉर्ड हो रहा है...',
        'Uploading...': 'अपलोड हो रहा है...',
        'Search GIFs...': 'GIF खोजें...',
        Stickers: 'स्टिकर',
        'More options': 'अधिक विकल्प',
        'Connecting...': 'कनेक्ट हो रहा है...',
        'Type a message... (@mention users)': 'संदेश लिखें... (@उपयोगकर्ता का उल्लेख करें)',
        'Add emoji': 'इमोजी जोड़ें',
        'Record voice message': 'वॉइस संदेश रिकॉर्ड करें',
        'Sign in to sync these settings across devices.': 'इन सेटिंग्स को डिवाइसों में सिंक करने के लिए साइन इन करें।'
    },
    ar: {
        Profile: 'الملف الشخصي',
        Friends: 'الأصدقاء',
        'Site Users': 'مستخدمو الموقع',
        Notifications: 'الإشعارات',
        'Direct Messages': 'الرسائل المباشرة',
        Rooms: 'الغرف',
        Settings: 'الإعدادات',
        'Media & Files': 'الوسائط والملفات',
        'Pinned Messages': 'الرسائل المثبتة',
        'Help / FAQ': 'المساعدة / الأسئلة الشائعة',
        'Report a Problem': 'الإبلاغ عن مشكلة',
        'Terms & Privacy Policy': 'الشروط وسياسة الخصوصية',
        About: 'حول',
        Logout: 'تسجيل الخروج',
        'Account Settings': 'إعدادات الحساب',
        Privacy: 'الخصوصية',
        'Notification Preferences': 'تفضيلات الإشعارات',
        Appearance: 'المظهر',
        'Language & Region': 'اللغة والمنطقة',
        'Back to Settings': 'العودة إلى الإعدادات',
        Language: 'اللغة',
        'Date Format': 'تنسيق التاريخ',
        'Time Format': 'تنسيق الوقت',
        'Time Zone': 'المنطقة الزمنية',
        Automatic: 'تلقائي',
        Manual: 'يدوي',
        '12-hour': '١٢ ساعة',
        '24-hour': '٢٤ ساعة',
        'Select time zone': 'اختر المنطقة الزمنية',
        'Language changes apply to the interface only. Messages from other users remain as written.': 'يغيّر اختيار اللغة واجهة التطبيق فقط. ستبقى رسائل المستخدمين الآخرين كما كُتبت.',
        Today: 'اليوم',
        Yesterday: 'أمس',
        now: 'الآن',
        Online: 'متصل',
        Offline: 'غير متصل',
        'New Messages': 'رسائل جديدة',
        Expires: 'ينتهي',
        'Last seen': 'آخر ظهور',
        'Search users...': 'البحث عن مستخدمين...',
        'Search blocked users...': 'البحث عن المستخدمين المحظورين...',
        'No messages yet': 'لا توجد رسائل بعد',
        'No friends yet': 'لا يوجد أصدقاء بعد',
        'Show link previews': 'إظهار معاينات الروابط',
        'Show timestamps': 'إظهار الطوابع الزمنية',
        'Auto-play GIFs': 'تشغيل صور GIF تلقائيًا',
        'Compact mode': 'الوضع المضغوط',
        'Dark Mode': 'الوضع الداكن',
        'Light Mode': 'الوضع الفاتح',
        'pinned messages': 'رسائل مثبتة',
        'Message options': 'خيارات الرسالة',
        'More reactions': 'مزيد من التفاعلات',
        Reply: 'رد',
        'Copy text': 'نسخ النص',
        Forward: 'إعادة توجيه',
        Mention: 'إشارة',
        Edit: 'تعديل',
        Unpin: 'إلغاء التثبيت',
        Pin: 'تثبيت',
        Report: 'إبلاغ',
        Delete: 'حذف',
        'Recording...': 'جارٍ التسجيل...',
        'Uploading...': 'جارٍ الرفع...',
        'Search GIFs...': 'ابحث عن صور GIF...',
        Stickers: 'ملصقات',
        'More options': 'مزيد من الخيارات',
        'Connecting...': 'جارٍ الاتصال...',
        'Type a message... (@mention users)': 'اكتب رسالة... (@اذكر مستخدمًا)',
        'Add emoji': 'إضافة رمز تعبيري',
        'Record voice message': 'تسجيل رسالة صوتية',
        'Sign in to sync these settings across devices.': 'سجّل الدخول لمزامنة هذه الإعدادات بين أجهزتك.'
    },
    zh: {
        Profile: '个人资料',
        Friends: '好友',
        'Site Users': '网站用户',
        Notifications: '通知',
        'Direct Messages': '私信',
        Rooms: '聊天室',
        Settings: '设置',
        'Media & Files': '媒体和文件',
        'Pinned Messages': '置顶消息',
        'Help / FAQ': '帮助 / 常见问题',
        'Report a Problem': '报告问题',
        'Terms & Privacy Policy': '条款与隐私政策',
        About: '关于',
        Logout: '退出登录',
        'Account Settings': '账户设置',
        Privacy: '隐私',
        'Notification Preferences': '通知偏好',
        Appearance: '外观',
        'Language & Region': '语言和地区',
        'Back to Settings': '返回设置',
        Language: '语言',
        'Date Format': '日期格式',
        'Time Format': '时间格式',
        'Time Zone': '时区',
        Automatic: '自动',
        Manual: '手动',
        '12-hour': '12 小时制',
        '24-hour': '24 小时制',
        'Select time zone': '选择时区',
        'Language changes apply to the interface only. Messages from other users remain as written.': '更改语言只会翻译应用界面，其他用户发送的消息保持原样。',
        Today: '今天',
        Yesterday: '昨天',
        now: '现在',
        Online: '在线',
        Offline: '离线',
        'New Messages': '新消息',
        Expires: '过期时间',
        'Last seen': '最后上线',
        'Search users...': '搜索用户...',
        'Search blocked users...': '搜索已屏蔽用户...',
        'No messages yet': '暂无消息',
        'No friends yet': '暂无好友',
        'Show link previews': '显示链接预览',
        'Show timestamps': '显示时间戳',
        'Auto-play GIFs': '自动播放 GIF',
        'Compact mode': '紧凑模式',
        'Dark Mode': '深色模式',
        'Light Mode': '浅色模式',
        'pinned messages': '条置顶消息',
        'Message options': '消息选项',
        'More reactions': '更多回应',
        Reply: '回复',
        'Copy text': '复制文本',
        Forward: '转发',
        Mention: '提及',
        Edit: '编辑',
        Unpin: '取消置顶',
        Pin: '置顶',
        Report: '举报',
        Delete: '删除',
        'Recording...': '正在录音...',
        'Uploading...': '正在上传...',
        'Search GIFs...': '搜索 GIF...',
        Stickers: '贴纸',
        'More options': '更多选项',
        'Connecting...': '正在连接...',
        'Type a message... (@mention users)': '输入消息...（@提及用户）',
        'Add emoji': '添加表情',
        'Record voice message': '录制语音消息',
        'Sign in to sync these settings across devices.': '登录以在不同设备间同步这些设置。'
    },
    ja: {
        Profile: 'プロフィール',
        Friends: '友達',
        'Site Users': 'サイトユーザー',
        Notifications: '通知',
        'Direct Messages': 'ダイレクトメッセージ',
        Rooms: 'ルーム',
        Settings: '設定',
        'Media & Files': 'メディアとファイル',
        'Pinned Messages': 'ピン留めしたメッセージ',
        'Help / FAQ': 'ヘルプ / FAQ',
        'Report a Problem': '問題を報告',
        'Terms & Privacy Policy': '利用規約とプライバシー',
        About: 'このアプリについて',
        Logout: 'ログアウト',
        'Account Settings': 'アカウント設定',
        Privacy: 'プライバシー',
        'Notification Preferences': '通知設定',
        Appearance: '外観',
        'Language & Region': '言語と地域',
        'Back to Settings': '設定に戻る',
        Language: '言語',
        'Date Format': '日付形式',
        'Time Format': '時刻形式',
        'Time Zone': 'タイムゾーン',
        Automatic: '自動',
        Manual: '手動',
        '12-hour': '12時間制',
        '24-hour': '24時間制',
        'Select time zone': 'タイムゾーンを選択',
        'Language changes apply to the interface only. Messages from other users remain as written.': '言語設定はアプリの表示だけに適用されます。他のユーザーのメッセージは翻訳されません。',
        Today: '今日',
        Yesterday: '昨日',
        now: '今',
        Online: 'オンライン',
        Offline: 'オフライン',
        'New Messages': '新着メッセージ',
        Expires: '有効期限',
        'Last seen': '最終オンライン',
        'Search users...': 'ユーザーを検索...',
        'Search blocked users...': 'ブロックしたユーザーを検索...',
        'No messages yet': 'メッセージはありません',
        'No friends yet': '友達はいません',
        'Show link previews': 'リンクのプレビューを表示',
        'Show timestamps': '時刻を表示',
        'Auto-play GIFs': 'GIFを自動再生',
        'Compact mode': 'コンパクトモード',
        'Dark Mode': 'ダークモード',
        'Light Mode': 'ライトモード',
        'pinned messages': '件のピン留めメッセージ',
        'Message options': 'メッセージのオプション',
        'More reactions': 'その他のリアクション',
        Reply: '返信',
        'Copy text': 'テキストをコピー',
        Forward: '転送',
        Mention: 'メンション',
        Edit: '編集',
        Unpin: 'ピン留めを解除',
        Pin: 'ピン留め',
        Report: '報告',
        Delete: '削除',
        'Recording...': '録音中...',
        'Uploading...': 'アップロード中...',
        'Search GIFs...': 'GIFを検索...',
        Stickers: 'ステッカー',
        'More options': 'その他のオプション',
        'Connecting...': '接続中...',
        'Type a message... (@mention users)': 'メッセージを入力...（@ユーザー）',
        'Add emoji': '絵文字を追加',
        'Record voice message': '音声メッセージを録音',
        'Sign in to sync these settings across devices.': 'ログインすると設定を複数のデバイスで同期できます。'
    }
};
const additionalTranslations = {
    Following: {
        es: 'Siguiendo',
        fr: 'Abonnements',
        de: 'Folge ich',
        hi: 'जिन्हें फ़ॉलो करते हैं',
        ar: 'أتابعهم',
        zh: '正在关注',
        ja: 'フォロー中'
    },
    'My Complaints': {
        es: 'Mis denuncias',
        fr: 'Mes signalements',
        de: 'Meine Beschwerden',
        hi: 'मेरी शिकायतें',
        ar: 'شكاواي',
        zh: '我的投诉',
        ja: '自分の通報'
    },
    'Moderation Reports': {
        es: 'Informes de moderación',
        fr: 'Rapports de modération',
        de: 'Moderationsberichte',
        hi: 'मॉडरेशन रिपोर्ट',
        ar: 'بلاغات الإشراف',
        zh: '版主报告',
        ja: 'モデレーションレポート'
    },
    'Moderation Logs': {
        es: 'Registros de moderación',
        fr: 'Journaux de modération',
        de: 'Moderationsprotokolle',
        hi: 'मॉडरेशन लॉग',
        ar: 'سجلات الإشراف',
        zh: '版主日志',
        ja: 'モデレーションログ'
    },
    'Dark Mode': {
        es: 'Modo oscuro',
        fr: 'Mode sombre',
        de: 'Dunkelmodus',
        hi: 'डार्क मोड',
        ar: 'الوضع الداكن',
        zh: '深色模式',
        ja: 'ダークモード'
    },
    'Light Mode': {
        es: 'Modo claro',
        fr: 'Mode clair',
        de: 'Hellmodus',
        hi: 'लाइट मोड',
        ar: 'الوضع الفاتح',
        zh: '浅色模式',
        ja: 'ライトモード'
    },
    'Sign in to save notification preferences.': {
        es: 'Inicia sesión para guardar las preferencias de notificación.',
        fr: 'Connectez-vous pour enregistrer vos préférences de notification.',
        de: 'Melde dich an, um Benachrichtigungseinstellungen zu speichern.',
        hi: 'सूचना प्राथमिकताएँ सहेजने के लिए साइन इन करें।',
        ar: 'سجّل الدخول لحفظ تفضيلات الإشعارات.',
        zh: '登录以保存通知偏好。',
        ja: '通知設定を保存するにはログインしてください。'
    },
    'Loading settings...': {
        es: 'Cargando configuración...',
        fr: 'Chargement des paramètres...',
        de: 'Einstellungen werden geladen...',
        hi: 'सेटिंग्स लोड हो रही हैं...',
        ar: 'جارٍ تحميل الإعدادات...',
        zh: '正在加载设置...',
        ja: '設定を読み込み中...'
    },
    'All messages': {
        es: 'Todos los mensajes',
        fr: 'Tous les messages',
        de: 'Alle Nachrichten',
        hi: 'सभी संदेश',
        ar: 'كل الرسائل',
        zh: '所有消息',
        ja: 'すべてのメッセージ'
    },
    'Mentions and direct messages only': {
        es: 'Solo menciones y mensajes directos',
        fr: 'Mentions et messages directs uniquement',
        de: 'Nur Erwähnungen und Direktnachrichten',
        hi: 'केवल उल्लेख और सीधे संदेश',
        ar: 'الإشارات والرسائل المباشرة فقط',
        zh: '仅提醒和私信',
        ja: 'メンションとダイレクトメッセージのみ'
    },
    Nothing: {
        es: 'Nada',
        fr: 'Aucune',
        de: 'Keine',
        hi: 'कुछ नहीं',
        ar: 'لا شيء',
        zh: '无',
        ja: 'なし'
    },
    'Alert me about room messages, mentions, and direct messages.': {
        es: 'Avísame de los mensajes de salas, las menciones y los mensajes directos.',
        fr: 'M’avertir des messages de salon, des mentions et des messages directs.',
        de: 'Benachrichtige mich über Raumnachrichten, Erwähnungen und Direktnachrichten.',
        hi: 'रूम संदेशों, उल्लेखों और सीधे संदेशों की सूचना दें।',
        ar: 'أعلمني برسائل الغرف والإشارات والرسائل المباشرة.',
        zh: '提醒我聊天室消息、提及和私信。',
        ja: 'ルームのメッセージ、メンション、DMを通知します。'
    },
    'Alert me only when someone mentions me or sends me a direct message.': {
        es: 'Avísame solo cuando alguien me mencione o me envíe un mensaje directo.',
        fr: 'M’avertir uniquement si quelqu’un me mentionne ou m’envoie un message direct.',
        de: 'Benachrichtige mich nur bei Erwähnungen und Direktnachrichten.',
        hi: 'केवल मुझे उल्लेख करने या सीधा संदेश भेजने पर सूचना दें।',
        ar: 'أعلمني فقط عندما يذكرني أحد أو يرسل لي رسالة مباشرة.',
        zh: '仅在有人提及我或发送私信时提醒我。',
        ja: 'メンションまたはDMを受信した場合のみ通知します。'
    },
    'Do not alert me about messages, mentions, or direct messages.': {
        es: 'No me avises de mensajes, menciones ni mensajes directos.',
        fr: 'Ne pas m’avertir des messages, mentions ou messages directs.',
        de: 'Benachrichtige mich nicht über Nachrichten, Erwähnungen oder Direktnachrichten.',
        hi: 'संदेशों, उल्लेखों या सीधे संदेशों की सूचना न दें।',
        ar: 'لا ترسل إشعارات بالرسائل أو الإشارات أو الرسائل المباشرة.',
        zh: '不要提醒我消息、提及或私信。',
        ja: 'メッセージ、メンション、DMを通知しません。'
    },
    'Browser alerts': {
        es: 'Alertas del navegador',
        fr: 'Alertes du navigateur',
        de: 'Browserbenachrichtigungen',
        hi: 'ब्राउज़र अलर्ट',
        ar: 'تنبيهات المتصفح',
        zh: '浏览器提醒',
        ja: 'ブラウザー通知'
    },
    'Browser alerts appear when the app is in the background. In-app mention alerts and unread counts remain separate.': {
        es: 'Las alertas del navegador aparecen cuando la aplicación está en segundo plano. Las menciones y los contadores de mensajes no leídos dentro de la aplicación se mantienen.',
        fr: 'Les alertes du navigateur s’affichent lorsque l’application est en arrière-plan. Les mentions et les compteurs non lus dans l’application restent distincts.',
        de: 'Browserbenachrichtigungen erscheinen, wenn die App im Hintergrund läuft. In-App-Erwähnungen und ungelesene Zähler bleiben davon unberührt.',
        hi: 'ऐप बैकग्राउंड में होने पर ब्राउज़र अलर्ट दिखते हैं। ऐप के उल्लेख और अपठित संदेशों की गिनती अलग रहती है।',
        ar: 'تظهر تنبيهات المتصفح عندما يكون التطبيق في الخلفية. تبقى إشعارات الإشارات وعدّادات غير المقروء منفصلة.',
        zh: '应用在后台时会显示浏览器提醒。应用内提及提醒和未读计数保持独立。',
        ja: 'アプリがバックグラウンドにあるときにブラウザー通知を表示します。アプリ内のメンション通知と未読数には影響しません。'
    },
    'Enable browser alerts': {
        es: 'Activar alertas del navegador',
        fr: 'Activer les alertes du navigateur',
        de: 'Browserbenachrichtigungen aktivieren',
        hi: 'ब्राउज़र अलर्ट चालू करें',
        ar: 'تفعيل تنبيهات المتصفح',
        zh: '启用浏览器提醒',
        ja: 'ブラウザー通知を有効にする'
    },
    'Browser alerts are enabled.': {
        es: 'Las alertas del navegador están activadas.',
        fr: 'Les alertes du navigateur sont activées.',
        de: 'Browserbenachrichtigungen sind aktiviert.',
        hi: 'ब्राउज़र अलर्ट चालू हैं।',
        ar: 'تنبيهات المتصفح مفعّلة.',
        zh: '浏览器提醒已启用。',
        ja: 'ブラウザー通知は有効です。'
    },
    'Browser alerts are blocked in your browser settings.': {
        es: 'Las alertas están bloqueadas en la configuración del navegador.',
        fr: 'Les alertes sont bloquées dans les paramètres du navigateur.',
        de: 'Benachrichtigungen sind in den Browsereinstellungen blockiert.',
        hi: 'आपकी ब्राउज़र सेटिंग्स में अलर्ट ब्लॉक हैं।',
        ar: 'التنبيهات محظورة في إعدادات المتصفح.',
        zh: '浏览器设置已阻止提醒。',
        ja: 'ブラウザー設定で通知がブロックされています。'
    },
    'This browser does not support browser alerts.': {
        es: 'Este navegador no admite alertas.',
        fr: 'Ce navigateur ne prend pas en charge les alertes.',
        de: 'Dieser Browser unterstützt keine Benachrichtigungen.',
        hi: 'यह ब्राउज़र अलर्ट का समर्थन नहीं करता।',
        ar: 'هذا المتصفح لا يدعم التنبيهات.',
        zh: '此浏览器不支持提醒。',
        ja: 'このブラウザーは通知に対応していません。'
    },
    'Sign in to manage privacy settings.': {
        es: 'Inicia sesión para administrar la privacidad.',
        fr: 'Connectez-vous pour gérer les paramètres de confidentialité.',
        de: 'Melde dich an, um die Datenschutzeinstellungen zu verwalten.',
        hi: 'गोपनीयता सेटिंग्स प्रबंधित करने के लिए साइन इन करें।',
        ar: 'سجّل الدخول لإدارة إعدادات الخصوصية.',
        zh: '登录以管理隐私设置。',
        ja: 'プライバシー設定を管理するにはログインしてください。'
    },
    'Privacy settings saved.': {
        es: 'Configuración de privacidad guardada.',
        fr: 'Paramètres de confidentialité enregistrés.',
        de: 'Datenschutzeinstellungen gespeichert.',
        hi: 'गोपनीयता सेटिंग्स सहेजी गईं।',
        ar: 'تم حفظ إعدادات الخصوصية.',
        zh: '隐私设置已保存。',
        ja: 'プライバシー設定を保存しました。'
    },
    'Last Seen': {
        es: 'Última vez',
        fr: 'Dernière activité',
        de: 'Zuletzt gesehen',
        hi: 'अंतिम बार देखा गया',
        ar: 'آخر ظهور',
        zh: '最后上线',
        ja: '最終オンライン'
    },
    'Choose who can see when you were last active.': {
        es: 'Elige quién puede ver tu última actividad.',
        fr: 'Choisissez qui peut voir votre dernière activité.',
        de: 'Lege fest, wer deine letzte Aktivität sehen kann.',
        hi: 'चुनें कि आपकी पिछली सक्रियता कौन देख सकता है।',
        ar: 'اختر من يمكنه رؤية آخر نشاط لك.',
        zh: '选择谁可以查看你的最近活跃时间。',
        ja: '最終アクティブ時刻を表示できる相手を選びます。'
    },
    'Online Status': {
        es: 'Estado en línea',
        fr: 'Statut en ligne',
        de: 'Online-Status',
        hi: 'ऑनलाइन स्थिति',
        ar: 'حالة الاتصال',
        zh: '在线状态',
        ja: 'オンライン状態'
    },
    'Show or hide your online indicator.': {
        es: 'Muestra u oculta tu indicador de conexión.',
        fr: 'Afficher ou masquer votre indicateur de présence.',
        de: 'Blende deine Online-Anzeige ein oder aus.',
        hi: 'अपना ऑनलाइन संकेतक दिखाएँ या छिपाएँ।',
        ar: 'أظهر أو أخفِ مؤشر اتصالك.',
        zh: '显示或隐藏你的在线状态。',
        ja: 'オンライン表示を切り替えます。'
    },
    'Who Can Message Me (DM)': {
        es: 'Quién puede enviarme mensajes directos',
        fr: 'Qui peut m’envoyer des messages directs',
        de: 'Wer mir Direktnachrichten senden kann',
        hi: 'मुझे कौन सीधे संदेश भेज सकता है',
        ar: 'من يمكنه مراسلتي مباشرة',
        zh: '谁可以给我发私信',
        ja: 'DMを送信できる相手'
    },
    'Choose who can start a direct message or send you one.': {
        es: 'Elige quién puede iniciar o enviarte un mensaje directo.',
        fr: 'Choisissez qui peut démarrer une conversation directe ou vous écrire.',
        de: 'Lege fest, wer dir Direktnachrichten senden kann.',
        hi: 'चुनें कि कौन सीधी बातचीत शुरू कर सकता है या आपको संदेश भेज सकता है।',
        ar: 'اختر من يمكنه بدء محادثة مباشرة أو مراسلتك.',
        zh: '选择谁可以发起私信或向你发送私信。',
        ja: 'DMを開始したり送信したりできる相手を選びます。'
    },
    'Who Can Add Me to Rooms': {
        es: 'Quién puede añadirme a salas',
        fr: 'Qui peut m’ajouter à des salons',
        de: 'Wer mich zu Räumen hinzufügen kann',
        hi: 'मुझे रूम में कौन जोड़ सकता है',
        ar: 'من يمكنه إضافتي إلى الغرف',
        zh: '谁可以邀请我加入聊天室',
        ja: 'ルームに追加できる相手'
    },
    'Choose who can invite you to join a room.': {
        es: 'Elige quién puede invitarte a una sala.',
        fr: 'Choisissez qui peut vous inviter dans un salon.',
        de: 'Lege fest, wer dich in einen Raum einladen kann.',
        hi: 'चुनें कि कौन आपको रूम में आमंत्रित कर सकता है।',
        ar: 'اختر من يمكنه دعوتك للانضمام إلى غرفة.',
        zh: '选择谁可以邀请你加入聊天室。',
        ja: 'ルームに招待できる相手を選びます。'
    },
    'Blocked Users': {
        es: 'Usuarios bloqueados',
        fr: 'Utilisateurs bloqués',
        de: 'Blockierte Nutzer',
        hi: 'ब्लॉक किए गए उपयोगकर्ता',
        ar: 'المستخدمون المحظورون',
        zh: '已屏蔽用户',
        ja: 'ブロックしたユーザー'
    },
    'Blocked users cannot send you direct messages.': {
        es: 'Los usuarios bloqueados no pueden enviarte mensajes directos.',
        fr: 'Les utilisateurs bloqués ne peuvent pas vous envoyer de messages directs.',
        de: 'Blockierte Nutzer können dir keine Direktnachrichten senden.',
        hi: 'ब्लॉक किए गए उपयोगकर्ता आपको सीधे संदेश नहीं भेज सकते।',
        ar: 'لا يمكن للمستخدمين المحظورين إرسال رسائل مباشرة إليك.',
        zh: '已屏蔽用户无法向你发送私信。',
        ja: 'ブロックしたユーザーからDMは届きません。'
    },
    'You have no blocked users.': {
        es: 'No tienes usuarios bloqueados.',
        fr: 'Vous n’avez bloqué aucun utilisateur.',
        de: 'Du hast keine Nutzer blockiert.',
        hi: 'आपने किसी उपयोगकर्ता को ब्लॉक नहीं किया है।',
        ar: 'لا يوجد مستخدمون محظورون.',
        zh: '你没有屏蔽任何用户。',
        ja: 'ブロックしたユーザーはいません。'
    },
    'Sign in to manage account settings.': {
        es: 'Inicia sesión para administrar la cuenta.',
        fr: 'Connectez-vous pour gérer les paramètres du compte.',
        de: 'Melde dich an, um die Kontoeinstellungen zu verwalten.',
        hi: 'खाता सेटिंग्स प्रबंधित करने के लिए साइन इन करें।',
        ar: 'سجّل الدخول لإدارة إعدادات الحساب.',
        zh: '登录以管理账户设置。',
        ja: 'アカウント設定を管理するにはログインしてください。'
    },
    'Display Name': {
        es: 'Nombre visible',
        fr: 'Nom affiché',
        de: 'Anzeigename',
        hi: 'प्रदर्शित नाम',
        ar: 'الاسم المعروض',
        zh: '显示名称',
        ja: '表示名'
    },
    'Change the name visible to other users.': {
        es: 'Cambia el nombre que ven los demás usuarios.',
        fr: 'Modifiez le nom visible par les autres utilisateurs.',
        de: 'Ändere den Namen, den andere Nutzer sehen.',
        hi: 'अन्य उपयोगकर्ताओं को दिखने वाला नाम बदलें।',
        ar: 'غيّر الاسم الذي يراه المستخدمون الآخرون.',
        zh: '更改其他用户看到的名称。',
        ja: '他のユーザーに表示される名前を変更します。'
    },
    'Your unique username identifies you across the site.': {
        es: 'Tu nombre de usuario único te identifica en el sitio.',
        fr: 'Votre nom d’utilisateur unique vous identifie sur le site.',
        de: 'Dein eindeutiger Benutzername identifiziert dich auf der Website.',
        hi: 'आपका विशिष्ट उपयोगकर्ता नाम साइट पर आपकी पहचान है।',
        ar: 'اسم المستخدم الفريد يعرّفك في الموقع.',
        zh: '你的唯一用户名用于在网站上识别你。',
        ja: 'サイト内であなたを識別するユーザー名です。'
    },
    'Email Address': {
        es: 'Correo electrónico',
        fr: 'Adresse e-mail',
        de: 'E-Mail-Adresse',
        hi: 'ईमेल पता',
        ar: 'البريد الإلكتروني',
        zh: '电子邮箱',
        ja: 'メールアドレス'
    },
    'View or change your registered email.': {
        es: 'Consulta o cambia tu correo registrado.',
        fr: 'Consultez ou modifiez votre adresse e-mail enregistrée.',
        de: 'Sieh deine registrierte E-Mail-Adresse ein oder ändere sie.',
        hi: 'अपना पंजीकृत ईमेल देखें या बदलें।',
        ar: 'اعرض بريدك الإلكتروني المسجل أو غيّره.',
        zh: '查看或更改注册邮箱。',
        ja: '登録メールアドレスを確認または変更します。'
    },
    Verified: {
        es: 'Verificado',
        fr: 'Vérifié',
        de: 'Verifiziert',
        hi: 'सत्यापित',
        ar: 'تم التحقق',
        zh: '已验证',
        ja: '確認済み'
    },
    'Not verified': {
        es: 'No verificado',
        fr: 'Non vérifié',
        de: 'Nicht verifiziert',
        hi: 'सत्यापित नहीं',
        ar: 'لم يتم التحقق',
        zh: '未验证',
        ja: '未確認'
    },
    'Current password': {
        es: 'Contraseña actual',
        fr: 'Mot de passe actuel',
        de: 'Aktuelles Passwort',
        hi: 'वर्तमान पासवर्ड',
        ar: 'كلمة المرور الحالية',
        zh: '当前密码',
        ja: '現在のパスワード'
    },
    'Change username': {
        es: 'Cambiar nombre de usuario',
        fr: 'Modifier le nom d’utilisateur',
        de: 'Benutzernamen ändern',
        hi: 'उपयोगकर्ता नाम बदलें',
        ar: 'تغيير اسم المستخدم',
        zh: '更改用户名',
        ja: 'ユーザー名を変更'
    },
    'Save email': {
        es: 'Guardar correo',
        fr: 'Enregistrer l’e-mail',
        de: 'E-Mail speichern',
        hi: 'ईमेल सहेजें',
        ar: 'حفظ البريد الإلكتروني',
        zh: '保存邮箱',
        ja: 'メールを保存'
    },
    'Send verification code': {
        es: 'Enviar código de verificación',
        fr: 'Envoyer le code de vérification',
        de: 'Bestätigungscode senden',
        hi: 'सत्यापन कोड भेजें',
        ar: 'إرسال رمز التحقق',
        zh: '发送验证码',
        ja: '確認コードを送信'
    },
    '6-digit code': {
        es: 'Código de 6 dígitos',
        fr: 'Code à 6 chiffres',
        de: '6-stelliger Code',
        hi: '6 अंकों का कोड',
        ar: 'رمز من 6 أرقام',
        zh: '6位验证码',
        ja: '6桁のコード'
    },
    Verify: {
        es: 'Verificar',
        fr: 'Vérifier',
        de: 'Bestätigen',
        hi: 'सत्यापित करें',
        ar: 'تحقق',
        zh: '验证',
        ja: '確認'
    },
    'Change your account password. You will need to sign in again.': {
        es: 'Cambia la contraseña de tu cuenta. Tendrás que iniciar sesión de nuevo.',
        fr: 'Modifiez le mot de passe du compte. Vous devrez vous reconnecter.',
        de: 'Ändere dein Kontopasswort. Danach musst du dich erneut anmelden.',
        hi: 'खाते का पासवर्ड बदलें। आपको फिर से साइन इन करना होगा।',
        ar: 'غيّر كلمة مرور حسابك. ستحتاج إلى تسجيل الدخول مجددًا.',
        zh: '更改账户密码后，你需要重新登录。',
        ja: 'アカウントのパスワードを変更します。再ログインが必要です。'
    },
    'New password': {
        es: 'Nueva contraseña',
        fr: 'Nouveau mot de passe',
        de: 'Neues Passwort',
        hi: 'नया पासवर्ड',
        ar: 'كلمة المرور الجديدة',
        zh: '新密码',
        ja: '新しいパスワード'
    },
    'New password (at least 6 characters)': {
        es: 'Nueva contraseña (mínimo 6 caracteres)',
        fr: 'Nouveau mot de passe (6 caractères minimum)',
        de: 'Neues Passwort (mindestens 6 Zeichen)',
        hi: 'नया पासवर्ड (कम से कम 6 अक्षर)',
        ar: 'كلمة مرور جديدة (6 أحرف على الأقل)',
        zh: '新密码（至少6个字符）',
        ja: '新しいパスワード（6文字以上）'
    },
    'Confirm new password': {
        es: 'Confirmar nueva contraseña',
        fr: 'Confirmer le nouveau mot de passe',
        de: 'Neues Passwort bestätigen',
        hi: 'नए पासवर्ड की पुष्टि करें',
        ar: 'تأكيد كلمة المرور الجديدة',
        zh: '确认新密码',
        ja: '新しいパスワードを確認'
    },
    'Permanently delete your account and sign-in details. Existing messages and conversation history will be preserved.': {
        es: 'Elimina permanentemente tu cuenta y tus datos de acceso. Se conservarán los mensajes y el historial de conversaciones existentes.',
        fr: 'Supprimez définitivement votre compte et vos identifiants. Les messages et l’historique des conversations seront conservés.',
        de: 'Lösche dein Konto und deine Anmeldedaten dauerhaft. Nachrichten und Gesprächsverläufe bleiben erhalten.',
        hi: 'अपना खाता और लॉगिन विवरण स्थायी रूप से हटाएँ। मौजूदा संदेश और बातचीत का इतिहास सुरक्षित रहेगा।',
        ar: 'احذف حسابك وبيانات تسجيل الدخول نهائيًا. ستُحفظ الرسائل وسجل المحادثات الحالي.',
        zh: '永久删除账户和登录信息。现有消息和对话记录将保留。',
        ja: 'アカウントとログイン情報を完全に削除します。既存のメッセージと会話履歴は保持されます。'
    },
    'Delete Account Permanently': {
        es: 'Eliminar cuenta permanentemente',
        fr: 'Supprimer définitivement le compte',
        de: 'Konto dauerhaft löschen',
        hi: 'खाता स्थायी रूप से हटाएँ',
        ar: 'حذف الحساب نهائيًا',
        zh: '永久删除账户',
        ja: 'アカウントを完全に削除'
    },
    'Save': {
        es: 'Guardar',
        fr: 'Enregistrer',
        de: 'Speichern',
        hi: 'सहेजें',
        ar: 'حفظ',
        zh: '保存',
        ja: '保存'
    },
    'Username': {
        es: 'Nombre de usuario',
        fr: 'Nom d’utilisateur',
        de: 'Benutzername',
        hi: 'उपयोगकर्ता नाम',
        ar: 'اسم المستخدم',
        zh: '用户名',
        ja: 'ユーザー名'
    },
    'Email address': {
        es: 'Correo electrónico',
        fr: 'Adresse e-mail',
        de: 'E-Mail-Adresse',
        hi: 'ईमेल पता',
        ar: 'البريد الإلكتروني',
        zh: '电子邮箱',
        ja: 'メールアドレス'
    },
    'Current password to change username': {
        es: 'Contraseña actual para cambiar el nombre de usuario',
        fr: 'Mot de passe actuel pour modifier le nom d’utilisateur',
        de: 'Aktuelles Passwort zum Ändern des Benutzernamens',
        hi: 'उपयोगकर्ता नाम बदलने के लिए वर्तमान पासवर्ड',
        ar: 'كلمة المرور الحالية لتغيير اسم المستخدم',
        zh: '更改用户名所需的当前密码',
        ja: 'ユーザー名変更用の現在のパスワード'
    },
    'Current password to change email': {
        es: 'Contraseña actual para cambiar el correo',
        fr: 'Mot de passe actuel pour modifier l’e-mail',
        de: 'Aktuelles Passwort zum Ändern der E-Mail-Adresse',
        hi: 'ईमेल बदलने के लिए वर्तमान पासवर्ड',
        ar: 'كلمة المرور الحالية لتغيير البريد الإلكتروني',
        zh: '更改邮箱所需的当前密码',
        ja: 'メール変更用の現在のパスワード'
    },
    'Type DELETE to confirm': {
        es: 'Escribe DELETE para confirmar',
        fr: 'Saisissez DELETE pour confirmer',
        de: 'Gib DELETE zur Bestätigung ein',
        hi: 'पुष्टि के लिए DELETE लिखें',
        ar: 'اكتب DELETE للتأكيد',
        zh: '输入 DELETE 以确认',
        ja: '確認するには DELETE と入力'
    },
    'Password to delete account': {
        es: 'Contraseña para eliminar la cuenta',
        fr: 'Mot de passe pour supprimer le compte',
        de: 'Passwort zum Löschen des Kontos',
        hi: 'खाता हटाने का पासवर्ड',
        ar: 'كلمة المرور لحذف الحساب',
        zh: '删除账户的密码',
        ja: 'アカウント削除用パスワード'
    },
    'Everyone': {
        es: 'Todos',
        fr: 'Tout le monde',
        de: 'Jeder',
        hi: 'सभी',
        ar: 'الجميع',
        zh: '所有人',
        ja: '全員'
    },
    'Nobody': {
        es: 'Nadie',
        fr: 'Personne',
        de: 'Niemand',
        hi: 'कोई नहीं',
        ar: 'لا أحد',
        zh: '任何人',
        ja: 'なし'
    },
    'Show': {
        es: 'Mostrar',
        fr: 'Afficher',
        de: 'Anzeigen',
        hi: 'दिखाएँ',
        ar: 'إظهار',
        zh: '显示',
        ja: '表示'
    },
    'Hide': {
        es: 'Ocultar',
        fr: 'Masquer',
        de: 'Ausblenden',
        hi: 'छिपाएँ',
        ar: 'إخفاء',
        zh: '隐藏',
        ja: '非表示'
    },
    'Accept': {
        es: 'Aceptar',
        fr: 'Accepter',
        de: 'Annehmen',
        hi: 'स्वीकार करें',
        ar: 'قبول',
        zh: '接受',
        ja: '承認'
    },
    'Decline': {
        es: 'Rechazar',
        fr: 'Refuser',
        de: 'Ablehnen',
        hi: 'अस्वीकार करें',
        ar: 'رفض',
        zh: '拒绝',
        ja: '拒否'
    },
    'My Friends': {
        es: 'Mis amigos',
        fr: 'Mes amis',
        de: 'Meine Freunde',
        hi: 'मेरे मित्र',
        ar: 'أصدقائي',
        zh: '我的好友',
        ja: '友達'
    },
    'Requests': {
        es: 'Solicitudes',
        fr: 'Demandes',
        de: 'Anfragen',
        hi: 'अनुरोध',
        ar: 'الطلبات',
        zh: '请求',
        ja: 'リクエスト'
    },
    'Send Message': {
        es: 'Enviar mensaje',
        fr: 'Envoyer un message',
        de: 'Nachricht senden',
        hi: 'संदेश भेजें',
        ar: 'إرسال رسالة',
        zh: '发送消息',
        ja: 'メッセージを送信'
    },
    'Remove Friend': {
        es: 'Eliminar amigo',
        fr: 'Retirer cet ami',
        de: 'Freund entfernen',
        hi: 'मित्र हटाएँ',
        ar: 'إزالة صديق',
        zh: '删除好友',
        ja: '友達を削除'
    },
    'Click on a user and send a friend request!': {
        es: '¡Haz clic en un usuario y envía una solicitud de amistad!',
        fr: 'Cliquez sur un utilisateur et envoyez une demande d’amitié !',
        de: 'Klicke auf einen Nutzer und sende eine Freundschaftsanfrage!',
        hi: 'किसी उपयोगकर्ता पर क्लिक करके मित्र अनुरोध भेजें!',
        ar: 'انقر على مستخدم وأرسل طلب صداقة!',
        zh: '点击用户并发送好友请求！',
        ja: 'ユーザーをクリックして友達リクエストを送りましょう！'
    },
    'wants to be friends': {
        es: 'quiere ser tu amigo',
        fr: 'souhaite devenir votre ami',
        de: 'möchte dein Freund sein',
        hi: 'आपसे मित्रता करना चाहता है',
        ar: 'يرغب في أن يكون صديقك',
        zh: '想和你成为好友',
        ja: '友達になりたいと希望しています'
    },
    'offline': {
        es: 'Desconectado',
        fr: 'Hors ligne',
        de: 'Offline',
        hi: 'ऑफ़लाइन',
        ar: 'غير متصل',
        zh: '离线',
        ja: 'オフライン'
    },
    'online': {
        es: 'En línea',
        fr: 'En ligne',
        de: 'Online',
        hi: 'ऑनलाइन',
        ar: 'متصل',
        zh: '在线',
        ja: 'オンライン'
    },
    'Loading...': {
        es: 'Cargando...',
        fr: 'Chargement...',
        de: 'Wird geladen...',
        hi: 'लोड हो रहा है...',
        ar: 'جارٍ التحميل...',
        zh: '正在加载...',
        ja: '読み込み中...'
    },
    'Saving...': {
        es: 'Guardando...',
        fr: 'Enregistrement...',
        de: 'Wird gespeichert...',
        hi: 'सहेजा जा रहा है...',
        ar: 'جارٍ الحفظ...',
        zh: '正在保存...',
        ja: '保存中...'
    },
    'Open menu': {
        es: 'Abrir menú',
        fr: 'Ouvrir le menu',
        de: 'Menü öffnen',
        hi: 'मेनू खोलें',
        ar: 'فتح القائمة',
        zh: '打开菜单',
        ja: 'メニューを開く'
    },
    'Toggle user list': {
        es: 'Mostrar u ocultar la lista de usuarios',
        fr: 'Afficher ou masquer la liste des utilisateurs',
        de: 'Nutzerliste ein- oder ausblenden',
        hi: 'उपयोगकर्ता सूची दिखाएँ या छिपाएँ',
        ar: 'إظهار أو إخفاء قائمة المستخدمين',
        zh: '切换用户列表',
        ja: 'ユーザー一覧を切り替える'
    },
    'Open direct messages': {
        es: 'Abrir mensajes directos',
        fr: 'Ouvrir les messages directs',
        de: 'Direktnachrichten öffnen',
        hi: 'सीधे संदेश खोलें',
        ar: 'فتح الرسائل المباشرة',
        zh: '打开私信',
        ja: 'ダイレクトメッセージを開く'
    },
    messages: {
        es: 'mensajes',
        fr: 'messages',
        de: 'Nachrichten',
        hi: 'संदेश',
        ar: 'رسائل',
        zh: '条消息',
        ja: '件のメッセージ'
    },
    users: {
        es: 'usuarios',
        fr: 'utilisateurs',
        de: 'Nutzer',
        hi: 'उपयोगकर्ता',
        ar: 'مستخدمين',
        zh: '位用户',
        ja: '人のユーザー'
    },
    'Searching Archive...': {
        es: 'Buscando en el archivo...',
        fr: 'Recherche dans les archives...',
        de: 'Archiv wird durchsucht...',
        hi: 'आर्काइव खोजा जा रहा है...',
        ar: 'جارٍ البحث في الأرشيف...',
        zh: '正在搜索归档...',
        ja: 'アーカイブを検索中...'
    },
    Results: {
        es: 'Resultados',
        fr: 'Résultats',
        de: 'Ergebnisse',
        hi: 'परिणाम',
        ar: 'نتائج',
        zh: '条结果',
        ja: '件の結果'
    },
    'No messages found': {
        es: 'No se encontraron mensajes',
        fr: 'Aucun message trouvé',
        de: 'Keine Nachrichten gefunden',
        hi: 'कोई संदेश नहीं मिला',
        ar: 'لم يتم العثور على رسائل',
        zh: '未找到消息',
        ja: 'メッセージが見つかりません'
    },
    'Try a different keyword': {
        es: 'Prueba con otra palabra clave',
        fr: 'Essayez un autre mot-clé',
        de: 'Versuche ein anderes Stichwort',
        hi: 'कोई अन्य कीवर्ड आज़माएँ',
        ar: 'جرّب كلمة مفتاحية أخرى',
        zh: '请尝试其他关键词',
        ja: '別のキーワードを試してください'
    },
    From: {
        es: 'De',
        fr: 'De',
        de: 'Von',
        hi: 'से',
        ar: 'من',
        zh: '来自',
        ja: '送信者'
    },
    Has: {
        es: 'Tiene',
        fr: 'Contient',
        de: 'Enthält',
        hi: 'शामिल है',
        ar: 'يحتوي على',
        zh: '包含',
        ja: '含む'
    },
    Before: {
        es: 'Antes',
        fr: 'Avant',
        de: 'Vor',
        hi: 'पहले',
        ar: 'قبل',
        zh: '之前',
        ja: '以前'
    },
    After: {
        es: 'Después',
        fr: 'Après',
        de: 'Nach',
        hi: 'बाद',
        ar: 'بعد',
        zh: '之后',
        ja: '以降'
    },
    Mentions: {
        es: 'Menciones',
        fr: 'Mentions',
        de: 'Erwähnungen',
        hi: 'उल्लेख',
        ar: 'الإشارات',
        zh: '提及',
        ja: 'メンション'
    },
    image: {
        es: 'imagen',
        fr: 'image',
        de: 'Bild',
        hi: 'छवि',
        ar: 'صورة',
        zh: '图片',
        ja: '画像'
    },
    file: {
        es: 'archivo',
        fr: 'fichier',
        de: 'Datei',
        hi: 'फ़ाइल',
        ar: 'ملف',
        zh: '文件',
        ja: 'ファイル'
    },
    link: {
        es: 'enlace',
        fr: 'lien',
        de: 'Link',
        hi: 'लिंक',
        ar: 'رابط',
        zh: '链接',
        ja: 'リンク'
    },
    gif: {
        es: 'GIF',
        fr: 'GIF',
        de: 'GIF',
        hi: 'GIF',
        ar: 'GIF',
        zh: 'GIF',
        ja: 'GIF'
    },
    voice: {
        es: 'voz',
        fr: 'audio',
        de: 'Sprachnachricht',
        hi: 'आवाज़',
        ar: 'صوت',
        zh: '语音',
        ja: '音声'
    },
    'Active Users': {
        es: 'Usuarios activos',
        fr: 'Utilisateurs actifs',
        de: 'Aktive Nutzer',
        hi: 'सक्रिय उपयोगकर्ता',
        ar: 'المستخدمون النشطون',
        zh: '活跃用户',
        ja: 'アクティブユーザー'
    },
    You: {
        es: 'Tú',
        fr: 'Vous',
        de: 'Du',
        hi: 'आप',
        ar: 'أنت',
        zh: '你',
        ja: 'あなた'
    },
    Message: {
        es: 'Mensaje a',
        fr: 'Message à',
        de: 'Nachricht an',
        hi: 'संदेश भेजें:',
        ar: 'مراسلة',
        zh: '发送消息给',
        ja: 'メッセージ:'
    },
    'Close active users': {
        es: 'Cerrar usuarios activos',
        fr: 'Fermer les utilisateurs actifs',
        de: 'Aktive Nutzer schließen',
        hi: 'सक्रिय उपयोगकर्ता बंद करें',
        ar: 'إغلاق المستخدمين النشطين',
        zh: '关闭活跃用户',
        ja: 'アクティブユーザーを閉じる'
    },
    'No users online yet': {
        es: 'Aún no hay usuarios en línea',
        fr: 'Aucun utilisateur en ligne pour le moment',
        de: 'Noch keine Nutzer online',
        hi: 'अभी कोई उपयोगकर्ता ऑनलाइन नहीं है',
        ar: 'لا يوجد مستخدمون متصلون بعد',
        zh: '暂无在线用户',
        ja: 'オンラインユーザーはいません'
    },
    Online: {
        es: 'En línea',
        fr: 'En ligne',
        de: 'Online',
        hi: 'ऑनलाइन',
        ar: 'متصل',
        zh: '在线',
        ja: 'オンライン'
    },
    Away: {
        es: 'Ausente',
        fr: 'Absent',
        de: 'Abwesend',
        hi: 'दूर',
        ar: 'غائب',
        zh: '离开',
        ja: '離席中'
    },
    Busy: {
        es: 'Ocupado',
        fr: 'Occupé',
        de: 'Beschäftigt',
        hi: 'व्यस्त',
        ar: 'مشغول',
        zh: '忙碌',
        ja: '取り込み中'
    },
    Offline: {
        es: 'Desconectado',
        fr: 'Hors ligne',
        de: 'Offline',
        hi: 'ऑफ़लाइन',
        ar: 'غير متصل',
        zh: '离线',
        ja: 'オフライン'
    },
    'Unknown location': {
        es: 'Ubicación desconocida',
        fr: 'Emplacement inconnu',
        de: 'Unbekannter Standort',
        hi: 'अज्ञात स्थान',
        ar: 'موقع غير معروف',
        zh: '位置未知',
        ja: '場所不明'
    },
    'Sign in to sync these settings across devices.': {
        es: 'Inicia sesión para sincronizar estos ajustes entre dispositivos.',
        fr: 'Connectez-vous pour synchroniser ces paramètres entre vos appareils.',
        de: 'Melde dich an, um diese Einstellungen geräteübergreifend zu synchronisieren.',
        hi: 'इन सेटिंग्स को डिवाइसों में सिंक करने के लिए साइन इन करें।',
        ar: 'سجّل الدخول لمزامنة هذه الإعدادات عبر الأجهزة.',
        zh: '登录以在多个设备间同步这些设置。',
        ja: 'サインインすると設定をデバイス間で同期できます。'
    },
    'User not found': {
        es: 'Usuario no encontrado',
        fr: 'Utilisateur introuvable',
        de: 'Nutzer nicht gefunden',
        hi: 'उपयोगकर्ता नहीं मिला',
        ar: 'لم يتم العثور على المستخدم',
        zh: '未找到用户',
        ja: 'ユーザーが見つかりません'
    },
    Unknown: {
        es: 'Desconocido',
        fr: 'Inconnu',
        de: 'Unbekannt',
        hi: 'अज्ञात',
        ar: 'غير معروف',
        zh: '未知',
        ja: '不明'
    },
    'Just now': {
        es: 'Justo ahora',
        fr: 'À l’instant',
        de: 'Gerade eben',
        hi: 'अभी-अभी',
        ar: 'الآن',
        zh: '刚刚',
        ja: 'たった今'
    },
    'minutes ago': {
        es: 'minutos atrás',
        fr: 'minutes plus tôt',
        de: 'Minuten zuvor',
        hi: 'मिनट पहले',
        ar: 'دقائق مضت',
        zh: '分钟前',
        ja: '分前'
    },
    'hours ago': {
        es: 'horas atrás',
        fr: 'heures plus tôt',
        de: 'Stunden zuvor',
        hi: 'घंटे पहले',
        ar: 'ساعات مضت',
        zh: '小时前',
        ja: '時間前'
    },
    'days ago': {
        es: 'días atrás',
        fr: 'jours plus tôt',
        de: 'Tage zuvor',
        hi: 'दिन पहले',
        ar: 'أيام مضت',
        zh: '天前',
        ja: '日前'
    },
    Admin: {
        es: 'Administrador',
        fr: 'Administrateur',
        de: 'Administrator',
        hi: 'एडमिन',
        ar: 'مسؤول',
        zh: '管理员',
        ja: '管理者'
    },
    Moderator: {
        es: 'Moderador',
        fr: 'Modérateur',
        de: 'Moderator',
        hi: 'मॉडरेटर',
        ar: 'مشرف',
        zh: '版主',
        ja: 'モデレーター'
    },
    Member: {
        es: 'Miembro',
        fr: 'Membre',
        de: 'Mitglied',
        hi: 'सदस्य',
        ar: 'عضو',
        zh: '成员',
        ja: 'メンバー'
    },
    Male: {
        es: 'Hombre',
        fr: 'Homme',
        de: 'Männlich',
        hi: 'पुरुष',
        ar: 'ذكر',
        zh: '男',
        ja: '男性'
    },
    Female: {
        es: 'Mujer',
        fr: 'Femme',
        de: 'Weiblich',
        hi: 'महिला',
        ar: 'أنثى',
        zh: '女',
        ja: '女性'
    },
    Other: {
        es: 'Otro',
        fr: 'Autre',
        de: 'Andere',
        hi: 'अन्य',
        ar: 'آخر',
        zh: '其他',
        ja: 'その他'
    },
    'Not specified': {
        es: 'No especificado',
        fr: 'Non spécifié',
        de: 'Nicht angegeben',
        hi: 'निर्दिष्ट नहीं',
        ar: 'غير محدد',
        zh: '未指定',
        ja: '未指定'
    },
    'Edit Profile': {
        es: 'Editar perfil',
        fr: 'Modifier le profil',
        de: 'Profil bearbeiten',
        hi: 'प्रोफ़ाइल संपादित करें',
        ar: 'تعديل الملف الشخصي',
        zh: '编辑个人资料',
        ja: 'プロフィールを編集'
    },
    'Unblock User': {
        es: 'Desbloquear usuario',
        fr: 'Débloquer l’utilisateur',
        de: 'Nutzer entsperren',
        hi: 'उपयोगकर्ता अनब्लॉक करें',
        ar: 'إلغاء حظر المستخدم',
        zh: '解除屏蔽用户',
        ja: 'ユーザーのブロックを解除'
    },
    'Block User': {
        es: 'Bloquear usuario',
        fr: 'Bloquer l’utilisateur',
        de: 'Nutzer blockieren',
        hi: 'उपयोगकर्ता को ब्लॉक करें',
        ar: 'حظر المستخدم',
        zh: '屏蔽用户',
        ja: 'ユーザーをブロック'
    },
    'Invite to Room': {
        es: 'Invitar a la sala',
        fr: 'Inviter dans le salon',
        de: 'In den Raum einladen',
        hi: 'रूम में आमंत्रित करें',
        ar: 'دعوة إلى الغرفة',
        zh: '邀请加入聊天室',
        ja: 'ルームに招待'
    },
    'Report Profile': {
        es: 'Reportar perfil',
        fr: 'Signaler le profil',
        de: 'Profil melden',
        hi: 'प्रोफ़ाइल रिपोर्ट करें',
        ar: 'الإبلاغ عن الملف الشخصي',
        zh: '举报个人资料',
        ja: 'プロフィールを報告'
    },
    'Kick from room': {
        es: 'Expulsar de la sala',
        fr: 'Expulser du salon',
        de: 'Aus dem Raum entfernen',
        hi: 'रूम से निकालें',
        ar: 'طرد من الغرفة',
        zh: '踢出聊天室',
        ja: 'ルームから退出させる'
    },
    'Unban from room': {
        es: 'Quitar bloqueo de la sala',
        fr: 'Lever le bannissement du salon',
        de: 'Sperre im Raum aufheben',
        hi: 'रूम से प्रतिबंध हटाएँ',
        ar: 'إلغاء الحظر من الغرفة',
        zh: '解除聊天室封禁',
        ja: 'ルームのBANを解除'
    },
    'Ban from room': {
        es: 'Bloquear en la sala',
        fr: 'Bannir du salon',
        de: 'Im Raum sperren',
        hi: 'रूम से प्रतिबंधित करें',
        ar: 'حظر من الغرفة',
        zh: '封禁于聊天室',
        ja: 'ルームからBAN'
    },
    'Platform ban': {
        es: 'Bloqueo de plataforma',
        fr: 'Bannissement de la plateforme',
        de: 'Plattform-Sperre',
        hi: 'प्लेटफ़ॉर्म प्रतिबंध',
        ar: 'حظر المنصة',
        zh: '平台封禁',
        ja: 'プラットフォームBAN'
    },
    'Remove Admin': {
        es: 'Quitar administrador',
        fr: 'Retirer le rôle administrateur',
        de: 'Administrator entfernen',
        hi: 'एडमिन हटाएँ',
        ar: 'إزالة المسؤول',
        zh: '移除管理员',
        ja: '管理者を解除'
    },
    'Promote to Admin': {
        es: 'Ascender a administrador',
        fr: 'Promouvoir administrateur',
        de: 'Zum Administrator ernennen',
        hi: 'एडमिन बनाएँ',
        ar: 'ترقية إلى مسؤول',
        zh: '提升为管理员',
        ja: '管理者に昇格'
    },
    'Promote to Mod': {
        es: 'Ascender a moderador',
        fr: 'Promouvoir modérateur',
        de: 'Zum Moderator ernennen',
        hi: 'मॉडरेटर बनाएँ',
        ar: 'ترقية إلى مشرف',
        zh: '提升为版主',
        ja: 'モデレーターに昇格'
    },
    'Remove Mod Status': {
        es: 'Quitar estado de moderador',
        fr: 'Retirer le rôle de modérateur',
        de: 'Moderatorstatus entfernen',
        hi: 'मॉडरेटर पद हटाएँ',
        ar: 'إزالة صفة المشرف',
        zh: '移除版主身份',
        ja: 'モデレーターを解除'
    },
    'Unmute from room': {
        es: 'Quitar silencio en la sala',
        fr: 'Rétablir dans le salon',
        de: 'Stummschaltung im Raum aufheben',
        hi: 'रूम में अनम्यूट करें',
        ar: 'إلغاء الكتم في الغرفة',
        zh: '解除聊天室禁言',
        ja: 'ルームのミュートを解除'
    },
    'Mute in room': {
        es: 'Silenciar en la sala',
        fr: 'Mettre en sourdine dans le salon',
        de: 'Im Raum stummschalten',
        hi: 'रूम में म्यूट करें',
        ar: 'كتم في الغرفة',
        zh: '在聊天室禁言',
        ja: 'ルームでミュート'
    },
    'Add Friend': {
        es: 'Añadir amigo',
        fr: 'Ajouter un ami',
        de: 'Freund hinzufügen',
        hi: 'मित्र जोड़ें',
        ar: 'إضافة صديق',
        zh: '添加好友',
        ja: '友達を追加'
    },
    'Verify your email': {
        es: 'Verifica tu correo electrónico',
        fr: 'Vérifiez votre adresse e-mail',
        de: 'E-Mail-Adresse bestätigen',
        hi: 'अपना ईमेल सत्यापित करें',
        ar: 'تحقق من بريدك الإلكتروني',
        zh: '验证您的电子邮件',
        ja: 'メールアドレスを確認'
    },
    'Verify your email to unlock all account features.': {
        es: 'Verifica tu correo para desbloquear todas las funciones de la cuenta.',
        fr: 'Vérifiez votre adresse e-mail pour débloquer toutes les fonctionnalités du compte.',
        de: 'Bestätige deine E-Mail-Adresse, um alle Kontofunktionen freizuschalten.',
        hi: 'खाते की सभी सुविधाएँ पाने के लिए अपना ईमेल सत्यापित करें।',
        ar: 'تحقق من بريدك الإلكتروني لفتح جميع ميزات الحساب.',
        zh: '验证电子邮件以解锁所有账户功能。',
        ja: 'メールアドレスを確認して、すべてのアカウント機能を利用しましょう。'
    },
    'Email verification code': {
        es: 'Código de verificación del correo',
        fr: 'Code de vérification de l’e-mail',
        de: 'E-Mail-Bestätigungscode',
        hi: 'ईमेल सत्यापन कोड',
        ar: 'رمز التحقق من البريد الإلكتروني',
        zh: '电子邮件验证码',
        ja: 'メール確認コード'
    },
    'Sending...': {
        es: 'Enviando...',
        fr: 'Envoi...',
        de: 'Wird gesendet...',
        hi: 'भेजा जा रहा है...',
        ar: 'جارٍ الإرسال...',
        zh: '正在发送...',
        ja: '送信中...'
    },
    'Verifying...': {
        es: 'Verificando...',
        fr: 'Vérification...',
        de: 'Wird überprüft...',
        hi: 'सत्यापित किया जा रहा है...',
        ar: 'جارٍ التحقق...',
        zh: '正在验证...',
        ja: '確認中...'
    },
    'Verify email': {
        es: 'Verificar correo',
        fr: 'Vérifier l’e-mail',
        de: 'E-Mail bestätigen',
        hi: 'ईमेल सत्यापित करें',
        ar: 'تحقق من البريد الإلكتروني',
        zh: '验证电子邮件',
        ja: 'メールを確認'
    },
    'Resend code': {
        es: 'Reenviar código',
        fr: 'Renvoyer le code',
        de: 'Code erneut senden',
        hi: 'कोड फिर से भेजें',
        ar: 'إعادة إرسال الرمز',
        zh: '重新发送验证码',
        ja: 'コードを再送信'
    },
    'Email verified': {
        es: 'Correo verificado',
        fr: 'E-mail vérifié',
        de: 'E-Mail bestätigt',
        hi: 'ईमेल सत्यापित',
        ar: 'تم التحقق من البريد الإلكتروني',
        zh: '电子邮件已验证',
        ja: 'メール確認済み'
    },
    Retry: {
        es: 'Reintentar',
        fr: 'Réessayer',
        de: 'Erneut versuchen',
        hi: 'फिर से प्रयास करें',
        ar: 'إعادة المحاولة',
        zh: '重试',
        ja: '再試行'
    },
    'Edit Your Profile': {
        es: 'Edita tu perfil',
        fr: 'Modifier votre profil',
        de: 'Profil bearbeiten',
        hi: 'अपनी प्रोफ़ाइल संपादित करें',
        ar: 'تعديل ملفك الشخصي',
        zh: '编辑个人资料',
        ja: 'プロフィールを編集'
    },
    'Tell us about yourself...': {
        es: 'Cuéntanos sobre ti...',
        fr: 'Parlez-nous de vous...',
        de: 'Erzähl uns etwas über dich...',
        hi: 'अपने बारे में बताएँ...',
        ar: 'أخبرنا عن نفسك...',
        zh: '介绍一下你自己...',
        ja: '自己紹介を入力してください...'
    },
    'Your age': {
        es: 'Tu edad',
        fr: 'Votre âge',
        de: 'Dein Alter',
        hi: 'आपकी उम्र',
        ar: 'عمرك',
        zh: '您的年龄',
        ja: '年齢'
    },
    'Save Changes': {
        es: 'Guardar cambios',
        fr: 'Enregistrer les modifications',
        de: 'Änderungen speichern',
        hi: 'परिवर्तन सहेजें',
        ar: 'حفظ التغييرات',
        zh: '保存更改',
        ja: '変更を保存'
    },
    Details: {
        es: 'Detalles',
        fr: 'Détails',
        de: 'Details',
        hi: 'विवरण',
        ar: 'التفاصيل',
        zh: '详细信息',
        ja: '詳細'
    },
    Role: {
        es: 'Rol',
        fr: 'Rôle',
        de: 'Rolle',
        hi: 'भूमिका',
        ar: 'الدور',
        zh: '角色',
        ja: '役割'
    },
    years: {
        es: 'años',
        fr: 'ans',
        de: 'Jahre',
        hi: 'वर्ष',
        ar: 'سنوات',
        zh: '岁',
        ja: '歳'
    },
    'Not set': {
        es: 'No establecido',
        fr: 'Non défini',
        de: 'Nicht festgelegt',
        hi: 'सेट नहीं है',
        ar: 'غير محدد',
        zh: '未设置',
        ja: '未設定'
    },
    Country: {
        es: 'País',
        fr: 'Pays',
        de: 'Land',
        hi: 'देश',
        ar: 'البلد',
        zh: '国家',
        ja: '国'
    },
    Joined: {
        es: 'Se unió',
        fr: 'Inscription',
        de: 'Beigetreten',
        hi: 'शामिल हुए',
        ar: 'انضم',
        zh: '加入时间',
        ja: '参加日'
    },
    Now: {
        es: 'Ahora',
        fr: 'Maintenant',
        de: 'Jetzt',
        hi: 'अभी',
        ar: 'الآن',
        zh: '现在',
        ja: '現在'
    },
    'Coming soon': {
        es: 'Próximamente',
        fr: 'Bientôt disponible',
        de: 'Demnächst',
        hi: 'जल्द आ रहा है',
        ar: 'قريبًا',
        zh: '即将推出',
        ja: '近日公開'
    },
    Mute: {
        es: 'Silenciar',
        fr: 'Mettre en sourdine',
        de: 'Stummschalten',
        hi: 'म्यूट करें',
        ar: 'كتم',
        zh: '禁言',
        ja: 'ミュート'
    },
    'They can continue viewing the room but cannot send messages while muted.': {
        es: 'Podrá seguir viendo la sala, pero no enviar mensajes mientras esté silenciado.',
        fr: 'Cette personne peut continuer à voir le salon, mais ne peut pas envoyer de messages pendant la mise en sourdine.',
        de: 'Die Person kann den Raum weiterhin sehen, aber während der Stummschaltung keine Nachrichten senden.',
        hi: 'वे रूम देख सकते हैं, लेकिन म्यूट रहने तक संदेश नहीं भेज सकते।',
        ar: 'يمكنه الاستمرار في مشاهدة الغرفة، لكن لا يمكنه إرسال الرسائل أثناء الكتم.',
        zh: '对方仍可查看聊天室，但在禁言期间无法发送消息。',
        ja: 'ミュート中もルームを閲覧できますが、メッセージは送信できません。'
    },
    Duration: {
        es: 'Duración',
        fr: 'Durée',
        de: 'Dauer',
        hi: 'अवधि',
        ar: 'المدة',
        zh: '时长',
        ja: '期間'
    },
    minute: {
        es: 'minuto',
        fr: 'minute',
        de: 'Minute',
        hi: 'मिनट',
        ar: 'دقيقة',
        zh: '分钟',
        ja: '分'
    },
    minutes: {
        es: 'minutos',
        fr: 'minutes',
        de: 'Minuten',
        hi: 'मिनट',
        ar: 'دقائق',
        zh: '分钟',
        ja: '分'
    },
    hour: {
        es: 'hora',
        fr: 'heure',
        de: 'Stunde',
        hi: 'घंटा',
        ar: 'ساعة',
        zh: '小时',
        ja: '時間'
    },
    hours: {
        es: 'horas',
        fr: 'heures',
        de: 'Stunden',
        hi: 'घंटे',
        ar: 'ساعات',
        zh: '小时',
        ja: '時間'
    },
    days: {
        es: 'días',
        fr: 'jours',
        de: 'Tage',
        hi: 'दिन',
        ar: 'أيام',
        zh: '天',
        ja: '日'
    },
    'Until manually unmuted': {
        es: 'Hasta que se quite el silencio manualmente',
        fr: 'Jusqu’au rétablissement manuel',
        de: 'Bis zur manuellen Aufhebung der Stummschaltung',
        hi: 'मैन्युअल रूप से अनम्यूट किए जाने तक',
        ar: 'حتى إلغاء الكتم يدويًا',
        zh: '直到手动解除禁言',
        ja: '手動でミュート解除するまで'
    },
    Reason: {
        es: 'Motivo',
        fr: 'Motif',
        de: 'Grund',
        hi: 'कारण',
        ar: 'السبب',
        zh: '原因',
        ja: '理由'
    },
    'Reason for the mute': {
        es: 'Motivo del silencio',
        fr: 'Motif de la mise en sourdine',
        de: 'Grund für die Stummschaltung',
        hi: 'म्यूट करने का कारण',
        ar: 'سبب الكتم',
        zh: '禁言原因',
        ja: 'ミュートの理由'
    },
    'Mute user': {
        es: 'Silenciar usuario',
        fr: 'Mettre l’utilisateur en sourdine',
        de: 'Nutzer stummschalten',
        hi: 'उपयोगकर्ता को म्यूट करें',
        ar: 'كتم المستخدم',
        zh: '禁言用户',
        ja: 'ユーザーをミュート'
    },
    'Media file': {
        es: 'Archivo multimedia',
        fr: 'Fichier multimédia',
        de: 'Mediendatei',
        hi: 'मीडिया फ़ाइल',
        ar: 'ملف وسائط',
        zh: '媒体文件',
        ja: 'メディアファイル'
    },
    'Shared by': {
        es: 'Compartido por',
        fr: 'Partagé par',
        de: 'Geteilt von',
        hi: 'द्वारा साझा किया गया',
        ar: 'تمت المشاركة بواسطة',
        zh: '分享者',
        ja: '共有者:'
    },
    'How do I create a room?': {
        es: '¿Cómo creo una sala?',
        fr: 'Comment créer un salon ?',
        de: 'Wie erstelle ich einen Raum?',
        hi: 'मैं रूम कैसे बनाऊँ?',
        ar: 'كيف أنشئ غرفة؟',
        zh: '如何创建聊天室？',
        ja: 'ルームを作成するには？'
    },
    'Open the Rooms panel from the menu and click "Create Room". Choose a name and visibility (public or private).': {
        es: 'Abre Salas en el menú y haz clic en «Crear sala». Elige un nombre y la visibilidad (pública o privada).',
        fr: 'Ouvrez Salons dans le menu et cliquez sur « Créer un salon ». Choisissez un nom et sa visibilité (public ou privé).',
        de: 'Öffne im Menü „Räume“ und klicke auf „Raum erstellen“. Wähle einen Namen und die Sichtbarkeit (öffentlich oder privat).',
        hi: 'मेनू में रूम खोलें और "रूम बनाएँ" पर क्लिक करें। नाम और दृश्यता (सार्वजनिक या निजी) चुनें।',
        ar: 'افتح لوحة الغرف من القائمة وانقر على "إنشاء غرفة". اختر اسمًا وإمكانية الظهور (عامة أو خاصة).',
        zh: '从菜单打开聊天室面板并点击“创建聊天室”，然后选择名称和可见性（公开或私人）。',
        ja: 'メニューからルームを開き、「ルームを作成」をクリックします。名前と公開設定（公開または非公開）を選択してください。'
    },
    'How do I send a direct message?': {
        es: '¿Cómo envío un mensaje directo?',
        fr: 'Comment envoyer un message direct ?',
        de: 'Wie sende ich eine Direktnachricht?',
        hi: 'मैं सीधा संदेश कैसे भेजूँ?',
        ar: 'كيف أرسل رسالة مباشرة؟',
        zh: '如何发送私信？',
        ja: 'ダイレクトメッセージを送るには？'
    },
    'Click on a user in the user list or go to Direct Messages from the menu.': {
        es: 'Haz clic en un usuario de la lista o abre Mensajes directos desde el menú.',
        fr: 'Cliquez sur un utilisateur dans la liste ou ouvrez Messages directs depuis le menu.',
        de: 'Klicke in der Nutzerliste auf jemanden oder öffne im Menü „Direktnachrichten“.',
        hi: 'उपयोगकर्ता सूची में किसी पर क्लिक करें या मेनू से सीधे संदेश खोलें।',
        ar: 'انقر على مستخدم في القائمة أو افتح الرسائل المباشرة من القائمة.',
        zh: '点击用户列表中的用户，或从菜单打开私信。',
        ja: 'ユーザー一覧から相手を選ぶか、メニューからダイレクトメッセージを開きます。'
    },
    'How do I block someone?': {
        es: '¿Cómo bloqueo a alguien?',
        fr: 'Comment bloquer quelqu’un ?',
        de: 'Wie blockiere ich jemanden?',
        hi: 'मैं किसी को ब्लॉक कैसे करूँ?',
        ar: 'كيف أحظر شخصًا؟',
        zh: '如何屏蔽用户？',
        ja: 'ユーザーをブロックするには？'
    },
    'Click on their profile and use the block option. You can manage blocked users from Site Users > Blocked.': {
        es: 'Abre su perfil y selecciona bloquear. Puedes administrar los bloqueos en Usuarios del sitio > Bloqueados.',
        fr: 'Ouvrez son profil et choisissez l’option de blocage. Gérez les utilisateurs bloqués dans Utilisateurs du site > Bloqués.',
        de: 'Öffne das Profil und wähle „Blockieren“. Gesperrte Nutzer kannst du unter „Nutzer“ > „Blockiert“ verwalten.',
        hi: 'उनकी प्रोफ़ाइल खोलें और ब्लॉक विकल्प चुनें। ब्लॉक किए गए उपयोगकर्ताओं को साइट उपयोगकर्ता > ब्लॉक किए गए में प्रबंधित करें।',
        ar: 'افتح ملفه الشخصي واختر الحظر. يمكنك إدارة المستخدمين المحظورين من مستخدمو الموقع > المحظورون.',
        zh: '打开其个人资料并选择屏蔽。可在“网站用户”>“已屏蔽”中管理已屏蔽用户。',
        ja: 'プロフィールを開いてブロックを選択します。サイトユーザー > ブロック済みから管理できます。'
    },
    'How do I change my avatar?': {
        es: '¿Cómo cambio mi avatar?',
        fr: 'Comment changer mon avatar ?',
        de: 'Wie ändere ich meinen Avatar?',
        hi: 'मैं अपना अवतार कैसे बदलूँ?',
        ar: 'كيف أغير صورتي الرمزية؟',
        zh: '如何更换头像？',
        ja: 'アバターを変更するには？'
    },
    'Go to your Profile and click on your avatar image to upload a new one.': {
        es: 'Ve a tu perfil y haz clic en el avatar para subir uno nuevo.',
        fr: 'Accédez à votre profil et cliquez sur votre avatar pour en importer un nouveau.',
        de: 'Öffne dein Profil und klicke auf den Avatar, um ein neues Bild hochzuladen.',
        hi: 'अपनी प्रोफ़ाइल पर जाएँ और नया अवतार अपलोड करने के लिए उस पर क्लिक करें।',
        ar: 'انتقل إلى ملفك الشخصي وانقر على الصورة الرمزية لتحميل صورة جديدة.',
        zh: '前往个人资料并点击头像即可上传新头像。',
        ja: 'プロフィールでアバター画像をクリックして新しい画像をアップロードします。'
    },
    'How do I use dark mode?': {
        es: '¿Cómo uso el modo oscuro?',
        fr: 'Comment utiliser le mode sombre ?',
        de: 'Wie verwende ich den Dunkelmodus?',
        hi: 'मैं डार्क मोड कैसे इस्तेमाल करूँ?',
        ar: 'كيف أستخدم الوضع الداكن؟',
        zh: '如何使用深色模式？',
        ja: 'ダークモードを使うには？'
    },
    'Go to Settings > Appearance and toggle the dark mode switch.': {
        es: 'Ve a Configuración > Apariencia y activa el modo oscuro.',
        fr: 'Accédez à Paramètres > Apparence et activez le mode sombre.',
        de: 'Öffne Einstellungen > Darstellung und aktiviere den Dunkelmodus.',
        hi: 'सेटिंग्स > दिखावट पर जाएँ और डार्क मोड चालू करें।',
        ar: 'انتقل إلى الإعدادات > المظهر وفعّل الوضع الداكن.',
        zh: '前往“设置”>“外观”并切换深色模式。',
        ja: '設定 > 外観からダークモードを切り替えます。'
    },
    'Thank you!': {
        es: '¡Gracias!',
        fr: 'Merci !',
        de: 'Vielen Dank!',
        hi: 'धन्यवाद!',
        ar: 'شكرًا لك!',
        zh: '谢谢！',
        ja: 'ありがとうございます！'
    },
    "Your report has been submitted. We'll look into it.": {
        es: 'Tu informe se ha enviado. Lo revisaremos.',
        fr: 'Votre signalement a été envoyé. Nous allons l’examiner.',
        de: 'Dein Bericht wurde gesendet. Wir werden ihn prüfen.',
        hi: 'आपकी रिपोर्ट भेज दी गई है। हम इसकी जाँच करेंगे।',
        ar: 'تم إرسال بلاغك. سنراجعه.',
        zh: '您的报告已提交，我们会进行处理。',
        ja: '報告を受け付けました。確認いたします。'
    },
    "Found a bug or issue? Let us know and we'll fix it as soon as possible.": {
        es: '¿Encontraste un error o problema? Avísanos y lo solucionaremos pronto.',
        fr: 'Vous avez trouvé un bug ou un problème ? Faites-le-nous savoir et nous le corrigerons au plus vite.',
        de: 'Hast du einen Fehler gefunden? Sag uns Bescheid, wir beheben ihn so schnell wie möglich.',
        hi: 'कोई बग या समस्या मिली? हमें बताएँ, हम इसे जल्द ठीक करेंगे।',
        ar: 'هل وجدت خطأ أو مشكلة؟ أخبرنا وسنعمل على إصلاحها في أقرب وقت.',
        zh: '发现错误或问题？请告诉我们，我们会尽快修复。',
        ja: '不具合を見つけましたか？お知らせください。できるだけ早く修正します。'
    },
    'Describe the problem...': {
        es: 'Describe el problema...',
        fr: 'Décrivez le problème...',
        de: 'Beschreibe das Problem...',
        hi: 'समस्या का विवरण दें...',
        ar: 'صف المشكلة...',
        zh: '描述问题...',
        ja: '問題の内容を入力してください...'
    },
    'Submit Report': {
        es: 'Enviar informe',
        fr: 'Envoyer le signalement',
        de: 'Bericht senden',
        hi: 'रिपोर्ट भेजें',
        ar: 'إرسال البلاغ',
        zh: '提交报告',
        ja: '報告を送信'
    },
    'Terms of Service': {
        es: 'Términos del servicio',
        fr: 'Conditions d’utilisation',
        de: 'Nutzungsbedingungen',
        hi: 'सेवा की शर्तें',
        ar: 'شروط الخدمة',
        zh: '服务条款',
        ja: '利用規約'
    },
    'By using Online Hangout, you agree to conduct yourself respectfully. Harassment, hate speech, and illegal content are strictly prohibited and may result in permanent bans.': {
        es: 'Al usar Online Hangout, aceptas comportarte con respeto. El acoso, el discurso de odio y el contenido ilegal están estrictamente prohibidos y pueden resultar en una suspensión permanente.',
        fr: 'En utilisant Online Hangout, vous acceptez de vous comporter avec respect. Le harcèlement, les discours haineux et les contenus illégaux sont strictement interdits et peuvent entraîner un bannissement définitif.',
        de: 'Mit der Nutzung von Online Hangout verpflichtest du dich zu respektvollem Verhalten. Belästigung, Hassrede und illegale Inhalte sind streng verboten und können zu einem dauerhaften Ausschluss führen.',
        hi: 'Online Hangout का उपयोग करके आप सम्मानजनक व्यवहार करने के लिए सहमत होते हैं। उत्पीड़न, घृणास्पद भाषण और अवैध सामग्री सख्त वर्जित हैं और स्थायी प्रतिबंध का कारण बन सकते हैं।',
        ar: 'باستخدام Online Hangout، توافق على التصرف باحترام. يُحظر تمامًا التحرش وخطاب الكراهية والمحتوى غير القانوني وقد يؤدي ذلك إلى الحظر الدائم.',
        zh: '使用 Online Hangout 即表示您同意保持尊重。严禁骚扰、仇恨言论和非法内容，违规可能导致永久封禁。',
        ja: 'Online Hangoutを利用する際は、他者を尊重してください。嫌がらせ、ヘイトスピーチ、違法なコンテンツは禁止されており、永久停止となる場合があります。'
    },
    'We collect minimal data necessary to provide the service. Your messages, profile information, and activity data are stored securely. We do not sell your personal information to third parties.': {
        es: 'Recopilamos los datos mínimos necesarios para prestar el servicio. Tus mensajes, información del perfil y actividad se almacenan de forma segura. No vendemos tu información personal a terceros.',
        fr: 'Nous collectons le minimum de données nécessaire au service. Vos messages, informations de profil et données d’activité sont stockés en toute sécurité. Nous ne vendons pas vos informations personnelles à des tiers.',
        de: 'Wir erheben nur die für den Dienst erforderlichen Daten. Nachrichten, Profilinformationen und Aktivitätsdaten werden sicher gespeichert. Wir verkaufen keine personenbezogenen Daten an Dritte.',
        hi: 'सेवा देने के लिए आवश्यक न्यूनतम डेटा ही एकत्र किया जाता है। आपके संदेश, प्रोफ़ाइल जानकारी और गतिविधि डेटा सुरक्षित रूप से रखे जाते हैं। हम आपकी व्यक्तिगत जानकारी तीसरे पक्ष को नहीं बेचते।',
        ar: 'نجمع الحد الأدنى من البيانات اللازمة لتقديم الخدمة. تُخزّن رسائلك ومعلومات ملفك الشخصي وبيانات نشاطك بأمان. لا نبيع معلوماتك الشخصية لأطراف ثالثة.',
        zh: '我们仅收集提供服务所需的最少数据。您的消息、个人资料和活动数据均会安全存储。我们不会向第三方出售您的个人信息。',
        ja: 'サービスの提供に必要な最小限のデータを収集します。メッセージ、プロフィール情報、活動データは安全に保管し、個人情報を第三者に販売することはありません。'
    },
    'Profile pictures and uploaded files are stored on our servers. You can delete your account and associated data at any time.': {
        es: 'Las fotos de perfil y los archivos subidos se almacenan en nuestros servidores. Puedes eliminar tu cuenta y los datos asociados en cualquier momento.',
        fr: 'Les photos de profil et fichiers importés sont stockés sur nos serveurs. Vous pouvez supprimer votre compte et les données associées à tout moment.',
        de: 'Profilbilder und hochgeladene Dateien werden auf unseren Servern gespeichert. Du kannst dein Konto und die zugehörigen Daten jederzeit löschen.',
        hi: 'प्रोफ़ाइल तस्वीरें और अपलोड की गई फ़ाइलें हमारे सर्वर पर रखी जाती हैं। आप कभी भी अपना खाता और संबंधित डेटा हटा सकते हैं।',
        ar: 'تُخزّن صور الملف الشخصي والملفات المرفوعة على خوادمنا. يمكنك حذف حسابك والبيانات المرتبطة به في أي وقت.',
        zh: '个人资料图片和上传的文件存储在我们的服务器上。您可以随时删除账户及相关数据。',
        ja: 'プロフィール画像とアップロードしたファイルはサーバーに保存されます。アカウントと関連データはいつでも削除できます。'
    },
    'Content Policy': {
        es: 'Política de contenido',
        fr: 'Politique relative au contenu',
        de: 'Inhaltsrichtlinie',
        hi: 'सामग्री नीति',
        ar: 'سياسة المحتوى',
        zh: '内容政策',
        ja: 'コンテンツポリシー'
    },
    'Users are responsible for the content they share. Moderators may remove content that violates community guidelines. Repeated violations will result in account suspension.': {
        es: 'Los usuarios son responsables del contenido que comparten. Los moderadores pueden eliminar contenido que infrinja las normas de la comunidad. Las infracciones reiteradas pueden suspender la cuenta.',
        fr: 'Les utilisateurs sont responsables du contenu partagé. Les modérateurs peuvent supprimer tout contenu qui enfreint les règles de la communauté. Les infractions répétées peuvent entraîner la suspension du compte.',
        de: 'Nutzer sind für ihre geteilten Inhalte verantwortlich. Moderatoren können Inhalte entfernen, die gegen die Gemeinschaftsregeln verstoßen. Wiederholte Verstöße führen zur Kontosperrung.',
        hi: 'उपयोगकर्ता अपनी साझा की गई सामग्री के लिए जिम्मेदार हैं। मॉडरेटर समुदाय दिशानिर्देशों का उल्लंघन करने वाली सामग्री हटा सकते हैं। बार-बार उल्लंघन करने पर खाता निलंबित हो सकता है।',
        ar: 'المستخدمون مسؤولون عن المحتوى الذي يشاركونه. يمكن للمشرفين إزالة المحتوى المخالف لإرشادات المجتمع. تؤدي المخالفات المتكررة إلى تعليق الحساب.',
        zh: '用户对自己分享的内容负责。版主可删除违反社区准则的内容。多次违规将导致账户暂停。',
        ja: '共有するコンテンツはユーザーの責任です。モデレーターはコミュニティガイドラインに違反するコンテンツを削除できます。違反を繰り返すとアカウントが停止されます。'
    },
    'A real-time chat application built with Next.js and NestJS. Connect with people, join rooms, and have conversations.': {
        es: 'Una aplicación de chat en tiempo real creada con Next.js y NestJS. Conéctate con otras personas, únete a salas y conversa.',
        fr: 'Une application de chat en temps réel conçue avec Next.js et NestJS. Échangez, rejoignez des salons et discutez.',
        de: 'Eine Echtzeit-Chat-Anwendung mit Next.js und NestJS. Vernetze dich, tritt Räumen bei und unterhalte dich.',
        hi: 'Next.js और NestJS से बना रियल-टाइम चैट ऐप। लोगों से जुड़ें, रूम में शामिल हों और बातचीत करें।',
        ar: 'تطبيق محادثة فوري مبني باستخدام Next.js وNestJS. تواصل مع الآخرين وانضم إلى الغرف وتحدث معهم.',
        zh: '使用 Next.js 和 NestJS 构建的实时聊天应用。与他人联系、加入聊天室并交谈。',
        ja: 'Next.jsとNestJSで構築されたリアルタイムチャットアプリです。人々とつながり、ルームに参加して会話できます。'
    },
    Rooms: {
        es: 'Salas',
        fr: 'Salons',
        de: 'Räume',
        hi: 'रूम',
        ar: 'الغرف',
        zh: '聊天室',
        ja: 'ルーム'
    },
    'My Rooms': {
        es: 'Mis salas',
        fr: 'Mes salons',
        de: 'Meine Räume',
        hi: 'मेरे रूम',
        ar: 'غرفي',
        zh: '我的聊天室',
        ja: '自分のルーム'
    },
    'Joined Rooms': {
        es: 'Salas a las que te has unido',
        fr: 'Salons rejoints',
        de: 'Beigetretene Räume',
        hi: 'जुड़े हुए रूम',
        ar: 'الغرف المنضم إليها',
        zh: '已加入的聊天室',
        ja: '参加中のルーム'
    },
    'Public Rooms': {
        es: 'Salas públicas',
        fr: 'Salons publics',
        de: 'Öffentliche Räume',
        hi: 'सार्वजनिक रूम',
        ar: 'الغرف العامة',
        zh: '公开聊天室',
        ja: '公開ルーム'
    },
    'Private Rooms': {
        es: 'Salas privadas',
        fr: 'Salons privés',
        de: 'Private Räume',
        hi: 'निजी रूम',
        ar: 'الغرف الخاصة',
        zh: '私人聊天室',
        ja: 'プライベートルーム'
    },
    Join: {
        es: 'Unirse',
        fr: 'Rejoindre',
        de: 'Beitreten',
        hi: 'जुड़ें',
        ar: 'انضمام',
        zh: '加入',
        ja: '参加'
    },
    'Manage bans': {
        es: 'Administrar bloqueos',
        fr: 'Gérer les bannissements',
        de: 'Sperren verwalten',
        hi: 'प्रतिबंध प्रबंधित करें',
        ar: 'إدارة الحظر',
        zh: '管理封禁',
        ja: 'BANを管理'
    },
    'Copy private room invite link': {
        es: 'Copiar enlace de invitación a la sala privada',
        fr: 'Copier le lien d’invitation au salon privé',
        de: 'Einladungslink für privaten Raum kopieren',
        hi: 'निजी रूम का आमंत्रण लिंक कॉपी करें',
        ar: 'نسخ رابط دعوة الغرفة الخاصة',
        zh: '复制私人聊天室邀请链接',
        ja: 'プライベートルームの招待リンクをコピー'
    },
    'Invite link copied to clipboard.': {
        es: 'Enlace de invitación copiado.',
        fr: 'Lien d’invitation copié.',
        de: 'Einladungslink in die Zwischenablage kopiert.',
        hi: 'आमंत्रण लिंक कॉपी किया गया।',
        ar: 'تم نسخ رابط الدعوة.',
        zh: '邀请链接已复制。',
        ja: '招待リンクをコピーしました。'
    },
    'Banned Users': {
        es: 'Usuarios bloqueados',
        fr: 'Utilisateurs bannis',
        de: 'Gesperrte Nutzer',
        hi: 'प्रतिबंधित उपयोगकर्ता',
        ar: 'المستخدمون المحظورون',
        zh: '已封禁用户',
        ja: 'BANされたユーザー'
    },
    'No active bans': {
        es: 'No hay bloqueos activos',
        fr: 'Aucun bannissement actif',
        de: 'Keine aktiven Sperren',
        hi: 'कोई सक्रिय प्रतिबंध नहीं',
        ar: 'لا توجد حالات حظر نشطة',
        zh: '没有有效封禁',
        ja: '有効なBANはありません'
    },
    Unban: {
        es: 'Quitar bloqueo',
        fr: 'Lever le bannissement',
        de: 'Entsperren',
        hi: 'प्रतिबंध हटाएँ',
        ar: 'إلغاء الحظر',
        zh: '解除封禁',
        ja: 'BAN解除'
    },
    'Room limit reached': {
        es: 'Se alcanzó el límite de salas',
        fr: 'Limite de salons atteinte',
        de: 'Raumlimit erreicht',
        hi: 'रूम की सीमा पूरी हो गई',
        ar: 'تم الوصول إلى حد الغرف',
        zh: '已达到聊天室上限',
        ja: 'ルーム上限に達しました'
    },
    'Create a new room': {
        es: 'Crear una sala nueva',
        fr: 'Créer un nouveau salon',
        de: 'Neuen Raum erstellen',
        hi: 'नया रूम बनाएँ',
        ar: 'إنشاء غرفة جديدة',
        zh: '创建新聊天室',
        ja: '新しいルームを作成'
    },
    Create: {
        es: 'Crear',
        fr: 'Créer',
        de: 'Erstellen',
        hi: 'बनाएँ',
        ar: 'إنشاء',
        zh: '创建',
        ja: '作成'
    },
    'Search rooms...': {
        es: 'Buscar salas...',
        fr: 'Rechercher des salons...',
        de: 'Räume suchen...',
        hi: 'रूम खोजें...',
        ar: 'ابحث عن الغرف...',
        zh: '搜索聊天室...',
        ja: 'ルームを検索...'
    },
    'No rooms found matching': {
        es: 'No se encontraron salas que coincidan con',
        fr: 'Aucun salon correspondant trouvé pour',
        de: 'Keine passenden Räume gefunden für',
        hi: 'इनसे मेल खाते रूम नहीं मिले:',
        ar: 'لم يتم العثور على غرف مطابقة لـ',
        zh: '未找到与此匹配的聊天室：',
        ja: '一致するルームが見つかりません:'
    },
    'Create New Room': {
        es: 'Crear una sala nueva',
        fr: 'Créer un nouveau salon',
        de: 'Neuen Raum erstellen',
        hi: 'नया रूम बनाएँ',
        ar: 'إنشاء غرفة جديدة',
        zh: '创建新聊天室',
        ja: '新しいルームを作成'
    },
    'Room Name': {
        es: 'Nombre de la sala',
        fr: 'Nom du salon',
        de: 'Raumname',
        hi: 'रूम का नाम',
        ar: 'اسم الغرفة',
        zh: '聊天室名称',
        ja: 'ルーム名'
    },
    'e.g., General Chat': {
        es: 'p. ej., Chat general',
        fr: 'ex. : Discussion générale',
        de: 'z. B. Allgemeiner Chat',
        hi: 'जैसे, सामान्य चैट',
        ar: 'مثال: الدردشة العامة',
        zh: '例如：综合聊天',
        ja: '例：一般チャット'
    },
    '3-50 characters; letters, numbers, spaces, hyphens, and underscores.': {
        es: '3-50 caracteres; letras, números, espacios, guiones y guiones bajos.',
        fr: '3 à 50 caractères ; lettres, chiffres, espaces, tirets et traits de soulignement.',
        de: '3–50 Zeichen; Buchstaben, Zahlen, Leerzeichen, Bindestriche und Unterstriche.',
        hi: '3-50 अक्षर; अक्षर, अंक, स्पेस, हाइफ़न और अंडरस्कोर।',
        ar: '3-50 حرفًا؛ أحرف وأرقام ومسافات وواصلات وشرطات سفلية.',
        zh: '3-50 个字符；可使用字母、数字、空格、连字符和下划线。',
        ja: '3～50文字。英数字、スペース、ハイフン、アンダースコアが使えます。'
    },
    Description: {
        es: 'Descripción',
        fr: 'Description',
        de: 'Beschreibung',
        hi: 'विवरण',
        ar: 'الوصف',
        zh: '描述',
        ja: '説明'
    },
    "What's this room about?": {
        es: '¿De qué trata esta sala?',
        fr: 'Quel est le sujet de ce salon ?',
        de: 'Worum geht es in diesem Raum?',
        hi: 'यह रूम किस बारे में है?',
        ar: 'ما موضوع هذه الغرفة؟',
        zh: '这个聊天室是关于什么的？',
        ja: 'このルームの概要を入力してください'
    },
    'Room Type': {
        es: 'Tipo de sala',
        fr: 'Type de salon',
        de: 'Raumtyp',
        hi: 'रूम का प्रकार',
        ar: 'نوع الغرفة',
        zh: '聊天室类型',
        ja: 'ルームの種類'
    },
    Public: {
        es: 'Pública',
        fr: 'Public',
        de: 'Öffentlich',
        hi: 'सार्वजनिक',
        ar: 'عامة',
        zh: '公开',
        ja: '公開'
    },
    Private: {
        es: 'Privada',
        fr: 'Privé',
        de: 'Privat',
        hi: 'निजी',
        ar: 'خاصة',
        zh: '私人',
        ja: 'プライベート'
    },
    'Anyone can find & join': {
        es: 'Cualquiera puede encontrarla y unirse',
        fr: 'Tout le monde peut le trouver et le rejoindre',
        de: 'Jeder kann ihn finden und beitreten',
        hi: 'कोई भी इसे ढूँढकर जुड़ सकता है',
        ar: 'يمكن لأي شخص العثور عليها والانضمام إليها',
        zh: '任何人都可以找到并加入',
        ja: '誰でも見つけて参加できます'
    },
    'Join via link only': {
        es: 'Solo se puede unirse mediante enlace',
        fr: 'Rejoindre uniquement via un lien',
        de: 'Beitritt nur über Link',
        hi: 'केवल लिंक से जुड़ सकते हैं',
        ar: 'الانضمام عبر الرابط فقط',
        zh: '仅可通过链接加入',
        ja: 'リンクからのみ参加できます'
    },
    'Creating...': {
        es: 'Creando...',
        fr: 'Création...',
        de: 'Wird erstellt...',
        hi: 'बनाया जा रहा है...',
        ar: 'جارٍ الإنشاء...',
        zh: '正在创建...',
        ja: '作成中...'
    },
    'Create Room': {
        es: 'Crear sala',
        fr: 'Créer un salon',
        de: 'Raum erstellen',
        hi: 'रूम बनाएँ',
        ar: 'إنشاء غرفة',
        zh: '创建聊天室',
        ja: 'ルームを作成'
    },
    'Failed to create room. Please try again.': {
        es: 'No se pudo crear la sala. Inténtalo de nuevo.',
        fr: 'Impossible de créer le salon. Veuillez réessayer.',
        de: 'Raum konnte nicht erstellt werden. Bitte versuche es erneut.',
        hi: 'रूम नहीं बनाया जा सका। कृपया फिर से प्रयास करें।',
        ar: 'تعذر إنشاء الغرفة. يرجى المحاولة مرة أخرى.',
        zh: '创建聊天室失败，请重试。',
        ja: 'ルームを作成できませんでした。もう一度お試しください。'
    },
    'Room names must be 3-50 characters and use only letters, numbers, spaces, hyphens, or underscores.': {
        es: 'Los nombres deben tener entre 3 y 50 caracteres y solo pueden usar letras, números, espacios, guiones o guiones bajos.',
        fr: 'Les noms doivent contenir entre 3 et 50 caractères et uniquement des lettres, chiffres, espaces, tirets ou traits de soulignement.',
        de: 'Raumnamen müssen 3–50 Zeichen lang sein und dürfen nur Buchstaben, Zahlen, Leerzeichen, Bindestriche oder Unterstriche enthalten.',
        hi: 'रूम का नाम 3-50 अक्षरों का होना चाहिए और उसमें केवल अक्षर, अंक, स्पेस, हाइफ़न या अंडरस्कोर हो सकते हैं।',
        ar: 'يجب أن يتراوح طول الاسم بين 3 و50 حرفًا وأن يحتوي على أحرف أو أرقام أو مسافات أو واصلات أو شرطات سفلية فقط.',
        zh: '聊天室名称必须为 3-50 个字符，且只能包含字母、数字、空格、连字符或下划线。',
        ja: 'ルーム名は3～50文字で、英数字、スペース、ハイフン、アンダースコアのみ使用できます。'
    },
    'Search messages...': {
        es: 'Buscar mensajes...',
        fr: 'Rechercher des messages...',
        de: 'Nachrichten suchen...',
        hi: 'संदेश खोजें...',
        ar: 'البحث عن الرسائل...',
        zh: '搜索消息...',
        ja: 'メッセージを検索...'
    },
    'Type a message...': {
        es: 'Escribe un mensaje...',
        fr: 'Écrire un message...',
        de: 'Nachricht eingeben...',
        hi: 'संदेश लिखें...',
        ar: 'اكتب رسالة...',
        zh: '输入消息...',
        ja: 'メッセージを入力...'
    },
    Messages: {
        es: 'Mensajes',
        fr: 'Messages',
        de: 'Nachrichten',
        hi: 'संदेश',
        ar: 'الرسائل',
        zh: '消息',
        ja: 'メッセージ'
    },
    'Say hello! 👋': {
        es: '¡Saluda! 👋',
        fr: 'Dites bonjour ! 👋',
        de: 'Sag Hallo! 👋',
        hi: 'नमस्ते कहें! 👋',
        ar: 'ألقِ التحية! 👋',
        zh: '打个招呼吧！👋',
        ja: '挨拶してみましょう！👋'
    },
    'No conversations yet': {
        es: 'Aún no hay conversaciones',
        fr: 'Aucune conversation pour le moment',
        de: 'Noch keine Unterhaltungen',
        hi: 'अभी कोई बातचीत नहीं',
        ar: 'لا توجد محادثات بعد',
        zh: '暂无对话',
        ja: '会話はまだありません'
    },
    'Click on a user to start messaging': {
        es: 'Haz clic en un usuario para empezar a escribir',
        fr: 'Cliquez sur un utilisateur pour commencer à discuter',
        de: 'Klicke auf einen Nutzer, um zu chatten',
        hi: 'बातचीत शुरू करने के लिए किसी उपयोगकर्ता पर क्लिक करें',
        ar: 'انقر على مستخدم لبدء المراسلة',
        zh: '点击用户即可开始聊天',
        ja: 'ユーザーをクリックしてメッセージを開始'
    },
    'Delete Chat': {
        es: 'Eliminar chat',
        fr: 'Supprimer la conversation',
        de: 'Chat löschen',
        hi: 'चैट हटाएँ',
        ar: 'حذف المحادثة',
        zh: '删除聊天',
        ja: 'チャットを削除'
    },
    'Advanced Filters': {
        es: 'Filtros avanzados',
        fr: 'Filtres avancés',
        de: 'Erweiterte Filter',
        hi: 'उन्नत फ़िल्टर',
        ar: 'عوامل تصفية متقدمة',
        zh: '高级筛选',
        ja: '詳細フィルター'
    },
    'Filter messages...': {
        es: 'Filtrar mensajes...',
        fr: 'Filtrer les messages...',
        de: 'Nachrichten filtern...',
        hi: 'संदेश फ़िल्टर करें...',
        ar: 'تصفية الرسائل...',
        zh: '筛选消息...',
        ja: 'メッセージを絞り込む...'
    },
    'Searching history...': {
        es: 'Buscando en el historial...',
        fr: 'Recherche dans l’historique...',
        de: 'Verlauf wird durchsucht...',
        hi: 'इतिहास खोजा जा रहा है...',
        ar: 'جارٍ البحث في السجل...',
        zh: '正在搜索历史记录...',
        ja: '履歴を検索中...'
    },
    'No results found': {
        es: 'No se encontraron resultados',
        fr: 'Aucun résultat trouvé',
        de: 'Keine Ergebnisse gefunden',
        hi: 'कोई परिणाम नहीं मिला',
        ar: 'لم يتم العثور على نتائج',
        zh: '未找到结果',
        ja: '結果が見つかりません'
    },
    'Try adjusting your filters or search terms': {
        es: 'Prueba a cambiar los filtros o los términos de búsqueda',
        fr: 'Essayez de modifier les filtres ou les termes recherchés',
        de: 'Passe die Filter oder Suchbegriffe an',
        hi: 'फ़िल्टर या खोज शब्द बदलकर देखें',
        ar: 'جرّب تعديل عوامل التصفية أو كلمات البحث',
        zh: '请尝试调整筛选条件或搜索词',
        ja: 'フィルターや検索語を変更してください'
    },
    'Search for messages from current room history': {
        es: 'Busca mensajes en el historial de la sala actual',
        fr: 'Rechercher des messages dans l’historique du salon actuel',
        de: 'Nachrichten im Verlauf des aktuellen Raums suchen',
        hi: 'वर्तमान रूम के इतिहास में संदेश खोजें',
        ar: 'ابحث عن رسائل في سجل الغرفة الحالية',
        zh: '搜索当前聊天室历史消息',
        ja: '現在のルーム履歴からメッセージを検索'
    },
    'No notifications': {
        es: 'No hay notificaciones',
        fr: 'Aucune notification',
        de: 'Keine Benachrichtigungen',
        hi: 'कोई सूचना नहीं',
        ar: 'لا توجد إشعارات',
        zh: '暂无通知',
        ja: '通知はありません'
    },
    'View All': {
        es: 'Ver todos',
        fr: 'Tout afficher',
        de: 'Alle anzeigen',
        hi: 'सभी देखें',
        ar: 'عرض الكل',
        zh: '查看全部',
        ja: 'すべて表示'
    },
    Blocked: {
        es: 'Bloqueados',
        fr: 'Bloqués',
        de: 'Blockiert',
        hi: 'ब्लॉक किए गए',
        ar: 'محظور',
        zh: '已屏蔽',
        ja: 'ブロック済み'
    },
    'No users found': {
        es: 'No se encontraron usuarios',
        fr: 'Aucun utilisateur trouvé',
        de: 'Keine Nutzer gefunden',
        hi: 'कोई उपयोगकर्ता नहीं मिला',
        ar: 'لم يتم العثور على مستخدمين',
        zh: '未找到用户',
        ja: 'ユーザーが見つかりません'
    },
    'No registered users found': {
        es: 'No se encontraron usuarios registrados',
        fr: 'Aucun utilisateur inscrit trouvé',
        de: 'Keine registrierten Nutzer gefunden',
        hi: 'कोई पंजीकृत उपयोगकर्ता नहीं मिला',
        ar: 'لم يتم العثور على مستخدمين مسجلين',
        zh: '未找到注册用户',
        ja: '登録ユーザーが見つかりません'
    },
    'No friends yet': {
        es: 'Aún no tienes amigos',
        fr: 'Vous n’avez pas encore d’amis',
        de: 'Noch keine Freunde',
        hi: 'अभी कोई मित्र नहीं',
        ar: 'لا يوجد أصدقاء بعد',
        zh: '暂无好友',
        ja: '友達はいません'
    },
    'No pending requests': {
        es: 'No hay solicitudes pendientes',
        fr: 'Aucune demande en attente',
        de: 'Keine ausstehenden Anfragen',
        hi: 'कोई लंबित अनुरोध नहीं',
        ar: 'لا توجد طلبات معلقة',
        zh: '没有待处理的请求',
        ja: '保留中のリクエストはありません'
    },
    'No blocked users found': {
        es: 'No se encontraron usuarios bloqueados',
        fr: 'Aucun utilisateur bloqué trouvé',
        de: 'Keine blockierten Nutzer gefunden',
        hi: 'कोई ब्लॉक किया उपयोगकर्ता नहीं मिला',
        ar: 'لم يتم العثور على مستخدمين محظورين',
        zh: '未找到已屏蔽用户',
        ja: 'ブロックしたユーザーが見つかりません'
    },
    'No blocked users': {
        es: 'No hay usuarios bloqueados',
        fr: 'Aucun utilisateur bloqué',
        de: 'Keine blockierten Nutzer',
        hi: 'कोई ब्लॉक किया उपयोगकर्ता नहीं',
        ar: 'لا يوجد مستخدمون محظورون',
        zh: '没有已屏蔽用户',
        ja: 'ブロックしたユーザーはいません'
    },
    'Unblock': {
        es: 'Desbloquear',
        fr: 'Débloquer',
        de: 'Entsperren',
        hi: 'अनब्लॉक करें',
        ar: 'إلغاء الحظر',
        zh: '解除屏蔽',
        ja: 'ブロック解除'
    },
    'Delete Account': {
        es: 'Eliminar cuenta',
        fr: 'Supprimer le compte',
        de: 'Konto löschen',
        hi: 'खाता हटाएँ',
        ar: 'حذف الحساب',
        zh: '删除账户',
        ja: 'アカウントを削除'
    },
    'No media or files shared yet': {
        es: 'Aún no se han compartido archivos ni medios',
        fr: 'Aucun média ou fichier partagé pour le moment',
        de: 'Noch keine Medien oder Dateien geteilt',
        hi: 'अभी कोई मीडिया या फ़ाइल साझा नहीं की गई',
        ar: 'لم تتم مشاركة وسائط أو ملفات بعد',
        zh: '尚未分享媒体或文件',
        ja: '共有されたメディアやファイルはありません'
    },
    'No pinned messages': {
        es: 'No hay mensajes fijados',
        fr: 'Aucun message épinglé',
        de: 'Keine angepinnten Nachrichten',
        hi: 'कोई पिन किया गया संदेश नहीं',
        ar: 'لا توجد رسائل مثبتة',
        zh: '没有置顶消息',
        ja: 'ピン留めされたメッセージはありません'
    }
};
const translate = (language, text)=>language === 'en' ? text : translations[language][text] || additionalTranslations[text]?.[language] || text;
const getTimeZone = (preferences)=>preferences.timeZoneMode === 'manual' ? preferences.manualTimeZone : undefined;
const getDateParts = (date, preferences)=>{
    const parts = new Intl.DateTimeFormat(preferences.language, {
        calendar: 'gregory',
        timeZone: getTimeZone(preferences),
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    }).formatToParts(date);
    return Object.fromEntries(parts.map((part)=>[
            part.type,
            part.value
        ]));
};
const formatDate = (date, preferences)=>{
    const parsedDate = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(parsedDate.getTime())) return '';
    const parts = getDateParts(parsedDate, preferences);
    return preferences.dateFormat === 'DD/MM/YYYY' ? `${parts.day}/${parts.month}/${parts.year}` : `${parts.month}/${parts.day}/${parts.year}`;
};
const formatTime = (date, preferences)=>{
    const parsedDate = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(parsedDate.getTime())) return '';
    return new Intl.DateTimeFormat(preferences.language, {
        timeZone: getTimeZone(preferences),
        hour: '2-digit',
        minute: '2-digit',
        hour12: preferences.timeFormat === '12h'
    }).format(parsedDate);
};
const formatDateTime = (date, preferences)=>`${formatDate(date, preferences)} ${formatTime(date, preferences)}`;
const getCalendarDateKey = (date, preferences)=>{
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        calendar: 'gregory',
        timeZone: getTimeZone(preferences),
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    }).formatToParts(date).map((part)=>[
            part.type,
            part.value
        ]));
    return `${parts.year}-${parts.month}-${parts.day}`;
};
const formatDateSeparator = (date, preferences, translateText)=>{
    const parsedDate = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(parsedDate.getTime())) return '';
    const now = new Date();
    const todayParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        calendar: 'gregory',
        timeZone: getTimeZone(preferences),
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    }).formatToParts(now).map((part)=>[
            part.type,
            part.value
        ]));
    const yesterday = new Date(Date.UTC(Number(todayParts.year), Number(todayParts.month) - 1, Number(todayParts.day) - 1));
    const dateKey = getCalendarDateKey(parsedDate, preferences);
    if (dateKey === getCalendarDateKey(now, preferences)) return translateText('Today');
    if (dateKey === yesterday.toISOString().slice(0, 10)) return translateText('Yesterday');
    return formatDate(parsedDate, preferences);
};
const formatRelativeTimestamp = (date, preferences, translateText)=>{
    const parsedDate = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(parsedDate.getTime())) return '';
    const now = new Date();
    const elapsed = now.getTime() - parsedDate.getTime();
    if (elapsed < 60_000) return translateText('now');
    if (getCalendarDateKey(parsedDate, preferences) === getCalendarDateKey(now, preferences)) {
        return formatTime(parsedDate, preferences);
    }
    if (elapsed < 7 * 24 * 60 * 60 * 1000) {
        return new Intl.DateTimeFormat(preferences.language, {
            timeZone: getTimeZone(preferences),
            weekday: 'short'
        }).format(parsedDate);
    }
    return formatDate(parsedDate, preferences);
};
const formatTimeAgo = (date, preferences, translateText)=>{
    const parsedDate = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(parsedDate.getTime())) return '';
    const seconds = Math.max(0, Math.floor((Date.now() - parsedDate.getTime()) / 1000));
    if (seconds < 60) return translateText('now');
    const relative = new Intl.RelativeTimeFormat(preferences.language, {
        numeric: 'auto'
    });
    if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), 'minute');
    if (seconds < 86400) return relative.format(-Math.floor(seconds / 3600), 'hour');
    if (seconds < 604800) return relative.format(-Math.floor(seconds / 86400), 'day');
    return formatDate(parsedDate, preferences);
};
if (typeof globalThis.$RefreshHelpers$ === 'object' && globalThis.$RefreshHelpers !== null) {
    __turbopack_context__.k.registerExports(__turbopack_context__.m, globalThis.$RefreshHelpers$);
}
}),
"[project]/pages/_app.tsx [client] (ecmascript)", ((__turbopack_context__) => {
"use strict";

__turbopack_context__.s([
    "DarkModeContext",
    ()=>DarkModeContext,
    "LanguageRegionContext",
    ()=>LanguageRegionContext,
    "default",
    ()=>App,
    "useDarkMode",
    ()=>useDarkMode,
    "useLanguageRegion",
    ()=>useLanguageRegion
]);
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$dist$2f$build$2f$polyfills$2f$process$2e$js__$5b$client$5d$__$28$ecmascript$29$__ = /*#__PURE__*/ __turbopack_context__.i("[project]/node_modules/next/dist/build/polyfills/process.js [client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$jsx$2d$dev$2d$runtime$2e$js__$5b$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/react/jsx-dev-runtime.js [client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/react/index.js [client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$router$2e$js__$5b$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/next/router.js [client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/utils/language-region.ts [client] (ecmascript)");
;
var _s = __turbopack_context__.k.signature(), _s1 = __turbopack_context__.k.signature(), _s2 = __turbopack_context__.k.signature();
;
;
;
;
const LanguageRegionContext = /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["createContext"])({
    preferences: __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"],
    updatePreferences: ()=>{},
    t: (text)=>text,
    formatDate: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatDate"])(date, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"]),
    formatTime: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatTime"])(date, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"]),
    formatDateTime: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatDateTime"])(date, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"]),
    formatDateSeparator: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatDateSeparator"])(date, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"], (text)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["translate"])(__TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"].language, text)),
    formatRelativeTimestamp: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatRelativeTimestamp"])(date, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"], (text)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["translate"])(__TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"].language, text)),
    formatTimeAgo: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatTimeAgo"])(date, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"], (text)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["translate"])(__TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"].language, text))
});
const useLanguageRegion = ()=>{
    _s();
    return (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useContext"])(LanguageRegionContext);
};
_s(useLanguageRegion, "gDsCjeeItUuvgOWf1v4qoK9RF6k=");
const DarkModeContext = /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["createContext"])({
    darkMode: false,
    toggleDarkMode: ()=>{},
    setDarkMode: ()=>{}
});
const useDarkMode = ()=>{
    _s1();
    return (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useContext"])(DarkModeContext);
};
_s1(useDarkMode, "gDsCjeeItUuvgOWf1v4qoK9RF6k=");
function App({ Component, pageProps }) {
    _s2();
    const router = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$router$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useRouter"])();
    const [darkMode, setDarkModeState] = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useState"])(false);
    const [mounted, setMounted] = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useState"])(false);
    const [languageRegion, setLanguageRegion] = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useState"])(__TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["DEFAULT_LANGUAGE_REGION_PREFERENCES"]);
    const updateLanguageRegion = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useCallback"])({
        "App.useCallback[updateLanguageRegion]": (preferences)=>{
            const normalized = (0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["normalizeLanguageRegionPreferences"])(preferences);
            setLanguageRegion(normalized);
            localStorage.setItem(__TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["LANGUAGE_REGION_STORAGE_KEY"], JSON.stringify(normalized));
            window.dispatchEvent(new CustomEvent('languageRegionChanged', {
                detail: normalized
            }));
        }
    }["App.useCallback[updateLanguageRegion]"], []);
    const t = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useCallback"])({
        "App.useCallback[t]": (text)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["translate"])(languageRegion.language, text)
    }["App.useCallback[t]"], [
        languageRegion.language
    ]);
    const loadSavedLanguageRegion = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useCallback"])({
        "App.useCallback[loadSavedLanguageRegion]": async ()=>{
            const token = localStorage.getItem('accessToken');
            if (!token) return;
            const apiBase = (("TURBOPACK compile-time value", "http://localhost:3001") || ("TURBOPACK compile-time value", "http://localhost:3001") || 'http://localhost:3001').replace(/\/+$/, '');
            try {
                const response = await fetch(`${apiBase}/api/auth/language-region`, {
                    credentials: 'include',
                    headers: {
                        Authorization: `Bearer ${token}`
                    },
                    cache: 'no-store'
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.message || 'Could not load language and region preferences.');
                const normalized = (0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["normalizeLanguageRegionPreferences"])(data);
                setLanguageRegion(normalized);
                localStorage.setItem(__TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["LANGUAGE_REGION_STORAGE_KEY"], JSON.stringify(normalized));
            } catch (error) {
                console.error('Could not load language and region preferences:', error);
            }
        }
    }["App.useCallback[loadSavedLanguageRegion]"], []);
    const localeContextValue = {
        preferences: languageRegion,
        updatePreferences: updateLanguageRegion,
        t,
        formatDate: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatDate"])(date, languageRegion),
        formatTime: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatTime"])(date, languageRegion),
        formatDateTime: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatDateTime"])(date, languageRegion),
        formatDateSeparator: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatDateSeparator"])(date, languageRegion, t),
        formatRelativeTimestamp: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatRelativeTimestamp"])(date, languageRegion, t),
        formatTimeAgo: (date)=>(0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["formatTimeAgo"])(date, languageRegion, t)
    };
    // Apply dark mode to document
    const applyDarkMode = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useCallback"])({
        "App.useCallback[applyDarkMode]": (isDark)=>{
            if (isDark) {
                document.documentElement.classList.add('dark');
            } else {
                document.documentElement.classList.remove('dark');
            }
        }
    }["App.useCallback[applyDarkMode]"], []);
    (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useEffect"])({
        "App.useEffect": ()=>{
            setMounted(true);
            const storedLanguageRegion = localStorage.getItem(__TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["LANGUAGE_REGION_STORAGE_KEY"]);
            if (storedLanguageRegion) {
                try {
                    setLanguageRegion((0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["normalizeLanguageRegionPreferences"])(JSON.parse(storedLanguageRegion)));
                } catch  {
                    console.error('Could not read saved language and region preferences.');
                }
            }
            // Check system preference and saved preference
            const savedMode = localStorage.getItem('darkMode');
            const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
            const isDark = savedMode !== null ? savedMode === 'true' : systemPrefersDark;
            setDarkModeState(isDark);
            applyDarkMode(isDark);
        }
    }["App.useEffect"], [
        applyDarkMode
    ]);
    (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useEffect"])({
        "App.useEffect": ()=>{
            void loadSavedLanguageRegion();
            router.events.on('routeChangeComplete', loadSavedLanguageRegion);
            return ({
                "App.useEffect": ()=>router.events.off('routeChangeComplete', loadSavedLanguageRegion)
            })["App.useEffect"];
        }
    }["App.useEffect"], [
        router.events,
        loadSavedLanguageRegion
    ]);
    (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useEffect"])({
        "App.useEffect": ()=>{
            const applyLanguageRegion = {
                "App.useEffect.applyLanguageRegion": (preferences)=>{
                    const normalized = (0, __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["normalizeLanguageRegionPreferences"])(preferences);
                    setLanguageRegion(normalized);
                    document.documentElement.lang = normalized.language;
                    document.documentElement.dir = normalized.language === 'ar' ? 'rtl' : 'ltr';
                }
            }["App.useEffect.applyLanguageRegion"];
            const handlePreferenceChange = {
                "App.useEffect.handlePreferenceChange": (event)=>{
                    applyLanguageRegion(event.detail);
                }
            }["App.useEffect.handlePreferenceChange"];
            const handleStorageChange = {
                "App.useEffect.handleStorageChange": (event)=>{
                    if (event.key !== __TURBOPACK__imported__module__$5b$project$5d2f$utils$2f$language$2d$region$2e$ts__$5b$client$5d$__$28$ecmascript$29$__["LANGUAGE_REGION_STORAGE_KEY"] || !event.newValue) return;
                    try {
                        applyLanguageRegion(JSON.parse(event.newValue));
                    } catch  {
                        console.error('Could not read updated language and region preferences.');
                    }
                }
            }["App.useEffect.handleStorageChange"];
            document.documentElement.lang = languageRegion.language;
            document.documentElement.dir = languageRegion.language === 'ar' ? 'rtl' : 'ltr';
            window.addEventListener('languageRegionChanged', handlePreferenceChange);
            window.addEventListener('storage', handleStorageChange);
            return ({
                "App.useEffect": ()=>{
                    window.removeEventListener('languageRegionChanged', handlePreferenceChange);
                    window.removeEventListener('storage', handleStorageChange);
                }
            })["App.useEffect"];
        }
    }["App.useEffect"], [
        languageRegion.language
    ]);
    // Listen for system theme changes
    (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useEffect"])({
        "App.useEffect": ()=>{
            const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
            const handleChange = {
                "App.useEffect.handleChange": (e)=>{
                    const savedMode = localStorage.getItem('darkMode');
                    // Only auto-switch if user hasn't manually set preference
                    if (savedMode === null) {
                        setDarkModeState(e.matches);
                        applyDarkMode(e.matches);
                    }
                }
            }["App.useEffect.handleChange"];
            mediaQuery.addEventListener('change', handleChange);
            return ({
                "App.useEffect": ()=>mediaQuery.removeEventListener('change', handleChange)
            })["App.useEffect"];
        }
    }["App.useEffect"], [
        applyDarkMode
    ]);
    // Listen for dark mode changes from other components/tabs
    (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useEffect"])({
        "App.useEffect": ()=>{
            const handleDarkModeChange = {
                "App.useEffect.handleDarkModeChange": ()=>{
                    const isDark = localStorage.getItem('darkMode') === 'true';
                    setDarkModeState(isDark);
                    applyDarkMode(isDark);
                }
            }["App.useEffect.handleDarkModeChange"];
            const handleStorageChange = {
                "App.useEffect.handleStorageChange": (e)=>{
                    if (e.key === 'darkMode') {
                        handleDarkModeChange();
                    }
                }
            }["App.useEffect.handleStorageChange"];
            window.addEventListener('darkModeChanged', handleDarkModeChange);
            window.addEventListener('storage', handleStorageChange);
            return ({
                "App.useEffect": ()=>{
                    window.removeEventListener('darkModeChanged', handleDarkModeChange);
                    window.removeEventListener('storage', handleStorageChange);
                }
            })["App.useEffect"];
        }
    }["App.useEffect"], [
        applyDarkMode
    ]);
    const toggleDarkMode = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useCallback"])({
        "App.useCallback[toggleDarkMode]": ()=>{
            const newMode = !darkMode;
            setDarkModeState(newMode);
            localStorage.setItem('darkMode', String(newMode));
            applyDarkMode(newMode);
            // Notify other components and tabs
            window.dispatchEvent(new CustomEvent('darkModeChanged', {
                detail: newMode
            }));
        }
    }["App.useCallback[toggleDarkMode]"], [
        darkMode,
        applyDarkMode
    ]);
    const setDarkMode = (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$index$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useCallback"])({
        "App.useCallback[setDarkMode]": (value)=>{
            setDarkModeState(value);
            localStorage.setItem('darkMode', String(value));
            applyDarkMode(value);
            window.dispatchEvent(new CustomEvent('darkModeChanged', {
                detail: value
            }));
        }
    }["App.useCallback[setDarkMode]"], [
        applyDarkMode
    ]);
    // Prevent hydration mismatch by not rendering until mounted
    if (!mounted) {
        return /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$jsx$2d$dev$2d$runtime$2e$js__$5b$client$5d$__$28$ecmascript$29$__["jsxDEV"])(LanguageRegionContext.Provider, {
            value: localeContextValue,
            children: /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$jsx$2d$dev$2d$runtime$2e$js__$5b$client$5d$__$28$ecmascript$29$__["jsxDEV"])("div", {
                style: {
                    visibility: 'hidden'
                },
                children: /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$jsx$2d$dev$2d$runtime$2e$js__$5b$client$5d$__$28$ecmascript$29$__["jsxDEV"])(Component, {
                    ...pageProps
                }, void 0, false, {
                    fileName: "[project]/pages/_app.tsx",
                    lineNumber: 233,
                    columnNumber: 11
                }, this)
            }, void 0, false, {
                fileName: "[project]/pages/_app.tsx",
                lineNumber: 232,
                columnNumber: 9
            }, this)
        }, void 0, false, {
            fileName: "[project]/pages/_app.tsx",
            lineNumber: 231,
            columnNumber: 7
        }, this);
    }
    return /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$jsx$2d$dev$2d$runtime$2e$js__$5b$client$5d$__$28$ecmascript$29$__["jsxDEV"])(LanguageRegionContext.Provider, {
        value: localeContextValue,
        children: /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$jsx$2d$dev$2d$runtime$2e$js__$5b$client$5d$__$28$ecmascript$29$__["jsxDEV"])(DarkModeContext.Provider, {
            value: {
                darkMode,
                toggleDarkMode,
                setDarkMode
            },
            children: /*#__PURE__*/ (0, __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$react$2f$jsx$2d$dev$2d$runtime$2e$js__$5b$client$5d$__$28$ecmascript$29$__["jsxDEV"])(Component, {
                ...pageProps
            }, void 0, false, {
                fileName: "[project]/pages/_app.tsx",
                lineNumber: 242,
                columnNumber: 9
            }, this)
        }, void 0, false, {
            fileName: "[project]/pages/_app.tsx",
            lineNumber: 241,
            columnNumber: 7
        }, this)
    }, void 0, false, {
        fileName: "[project]/pages/_app.tsx",
        lineNumber: 240,
        columnNumber: 5
    }, this);
}
_s2(App, "p4fX0mbhYhop1OMOEWyomA5DRPQ=", false, function() {
    return [
        __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$router$2e$js__$5b$client$5d$__$28$ecmascript$29$__["useRouter"]
    ];
});
_c = App;
var _c;
__turbopack_context__.k.register(_c, "App");
if (typeof globalThis.$RefreshHelpers$ === 'object' && globalThis.$RefreshHelpers !== null) {
    __turbopack_context__.k.registerExports(__turbopack_context__.m, globalThis.$RefreshHelpers$);
}
}),
"[next]/entry/page-loader.ts { PAGE => \"[project]/pages/_app.tsx [client] (ecmascript)\" } [client] (ecmascript)", ((__turbopack_context__, module, exports) => {

const PAGE_PATH = "/_app";
(window.__NEXT_P = window.__NEXT_P || []).push([
    PAGE_PATH,
    ()=>{
        return __turbopack_context__.r("[project]/pages/_app.tsx [client] (ecmascript)");
    }
]);
// @ts-expect-error module.hot exists
if (module.hot) {
    // @ts-expect-error module.hot exists
    module.hot.dispose(function() {
        window.__NEXT_P.push([
            PAGE_PATH
        ]);
    });
}
}),
"[hmr-entry]/hmr-entry.js { ENTRY => \"[project]/pages/_app\" }", ((__turbopack_context__) => {
"use strict";

__turbopack_context__.r("[next]/entry/page-loader.ts { PAGE => \"[project]/pages/_app.tsx [client] (ecmascript)\" } [client] (ecmascript)");
}),
]);

//# sourceMappingURL=%5Broot-of-the-server%5D__6c53eddc._.js.map
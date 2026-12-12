#!/usr/bin/env python3
"""Static capability and request-boundary audit for the Safari trimmer v0.6.5."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXT = ROOT / "extension"
errors: list[str] = []

try:
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
except Exception as exc:
    print(f"FAIL: manifest.json could not be parsed: {exc}")
    raise SystemExit(1)

if manifest.get("manifest_version") != 3:
    errors.append("manifest_version must be 3")
if manifest.get("version") != "0.6.5":
    errors.append("manifest version must be 0.6.5")
if set(manifest.get("permissions", [])) != {"activeTab", "scripting", "storage"}:
    errors.append("permissions must be exactly activeTab + scripting + storage")
for key in (
    "host_permissions", "optional_host_permissions", "content_scripts",
    "externally_connectable", "web_accessible_resources",
):
    if key in manifest:
        errors.append(f"forbidden manifest key: {key}")
if manifest.get("background") != {"service_worker": "shortcut.js"}:
    errors.append("background must be exactly the local shortcut.js service worker")
if manifest.get("commands") != {"open-space-cleanup": {
    "suggested_key": {"mac": "Command+Shift+Y"},
    "description": "Open Space Trimmer cleanup panel",
}}:
    errors.append("commands must contain only the Mac-only open-space-cleanup shortcut")

forbidden = {
    r"\b(?:globalThis|window|self)\s*\.\s*fetch\b|\bfetch\s*(?:\(|\?\.|\.\s*bind)": "fetch",
    r"\bXMLHttpRequest\b": "XMLHttpRequest",
    r"\bWebSocket\b": "WebSocket",
    r"\bsendBeacon\b": "sendBeacon",
    r"\bdocument\.cookie\b": "document.cookie",
    r"\b(?:browser|chrome)\.cookies\b": "cookies API",
    r"\b(?:browser|chrome)\.webRequest\b": "webRequest API",
    r"\bnativeMessaging\b": "nativeMessaging",
    r"\bsendNativeMessage\b": "sendNativeMessage",
    r"\beval\s*\(": "eval",
    r"\bnew\s+Function\b": "new Function",
    r"\bsessionStorage\b": "sessionStorage",
    r"\bindexedDB\b": "IndexedDB",
    r"\blocalStorage\b": "localStorage",
    r"\bnavigator\.credentials\b": "credential manager",
    r"\bwindow\.open\s*\(": "window.open",
    r"\blocation\.(?:assign|replace)\s*\(": "location navigation",
}
allowed_urls = {
    "https://chatgpt.com/library?tab=all", "https://chatgpt.com/library?tab=all&category=documents",
    "https://chatgpt.com/space?tab=all", "https://chatgpt.com/space?tab=all&category=documents",
}
url_re = re.compile(r"https?://[^\s'\"<>`]+")
project_anchors = {
    "popup.html": {"https://foenkelito.github.io/Space-Trimmer/", "https://github.com/Foenkelito/Space-Trimmer", "https://ko-fi.com/foenkelito"},
    "space_sweep.js": {"https://ko-fi.com/foenkelito"},
}
static_anchor = re.compile(r'<a(?: [a-z]+="[^"<>]*"){3}>')

for path in sorted(EXT.rglob("*")):
    if not path.is_file() or path.suffix.lower() not in {".js", ".html", ".css", ".json"}:
        continue
    text = path.read_text(encoding="utf-8")
    rel = path.relative_to(ROOT)
    if path.suffix.lower() in {".js", ".html"}:
        for pattern, name in forbidden.items():
            if path.name == "space_api.js" and name == "fetch":
                continue  # Its sole transport is checked against the exact contract below.
            if re.search(pattern, text):
                errors.append(f"{rel}: forbidden {name}")
    url_text = text
    if path.name == "space_api.js":
        # This JWT-claim namespace is a property key, never a request destination.
        url_text = url_text.replace("claims?.['https://api.openai.com/auth']", "claims?.['native-auth-claims']")
    if path.name == "space_sweep.js":
        url_text = url_text.replace("url.origin === 'https://chatgpt.com'", "url.origin === 'expected-origin'")
    if path.name in project_anchors:
        # Permit only deliberate anchor navigation. Other uses of these URLs remain subject to the audit.
        for anchor in static_anchor.findall(text):
            attrs = dict(re.findall(r' ([a-z]+)="([^"<>]*)"', anchor))
            if (set(attrs) == {"href", "rel", "target"} and attrs["target"] == "_blank"
                    and set(attrs["rel"].split()) == {"noopener", "noreferrer"}
                    and attrs["href"] in project_anchors[path.name]):
                url_text = url_text.replace(anchor, "<a>")
    for found in url_re.findall(url_text):
        normalized = found.replace("&amp;", "&").rstrip(".,);]}\"")
        if normalized not in allowed_urls and not (path.name == "space_api.js" and normalized == "https://chatgpt.com"):
            errors.append(f"{rel}: unexpected URL {found}")
    if path.suffix.lower() == ".html":
        for match in re.finditer(r"<(?:script|img|iframe|link)\b[^>]*(?:src|href)=[\"']([^\"']+)", text, re.I):
            if match.group(1).startswith(("http://", "https://", "//")):
                errors.append(f"{rel}: remote resource {match.group(1)}")

settings = (EXT / "settings.js").read_text(encoding="utf-8")
popup = (EXT / "popup.js").read_text(encoding="utf-8")
popup_html = (EXT / "popup.html").read_text(encoding="utf-8")
popup_css = (EXT / "popup.css").read_text(encoding="utf-8")
popup_boot = (EXT / "popup-bootstrap.js").read_text(encoding="utf-8")
scanner = (EXT / "scanner.js").read_text(encoding="utf-8")
space = (EXT / "space.js").read_text(encoding="utf-8")
space_api = (EXT / "space_api.js").read_text(encoding="utf-8")
space_sweep = (EXT / "space_sweep.js").read_text(encoding="utf-8")
shortcut = (EXT / "shortcut.js").read_text(encoding="utf-8")

for contract in (
    "if (typeof document === 'undefined' && typeof importScripts === 'function')",
    "const commandName = 'open-space-cleanup';",
    "async function open(tab, options, executeScript)",
    "!Number.isInteger(tab?.id)", "tab.id < 0",
    "globalThis.LCLTSettings?.spaceScopeForUrl(tab.url) !== 'all'",
    "const target = { tabId: tab.id };",
    "files: ['space_policy.js', 'space_api.js', 'space_sweep.js']",
    "return globalThis.LocalChatGPTSpaceSweep.start(cleanupOptions);",
    "args: [options]",
    "globalThis.LCLTSpaceShortcut = Object.freeze({ open });",
    "if (typeof document === 'undefined' && globalThis.browser?.commands?.onCommand)",
    "api.commands.onCommand.addListener((command, tab) =>",
    "if (command !== commandName) return;",
    "return open(tab, {}, details => api.scripting.executeScript(details)).catch(() => undefined);",
):
    if re.sub(r"\s+", "", contract) not in re.sub(r"\s+", "", shortcut):
        errors.append(f"missing bounded keyboard-launch contract: {contract}")
if re.findall(r"\bimportScripts\s*\(([^)]*)\)", shortcut) != ["'settings.js'"]:
    errors.append("Shortcut worker may import only the local settings.js route validator")
if re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.addListener\s*\(", shortcut) != ["api.commands.onCommand"]:
    errors.append("Shortcut worker may register only the exact command listener")
if len(re.findall(r"(?<![.\w])executeScript\s*\(", shortcut)) != 2 or \
        re.findall(r"\bfiles\s*:\s*(\[[^\]]*\])", shortcut) != ["['space_policy.js', 'space_api.js', 'space_sweep.js']"]:
    errors.append("Shortcut may inject only the existing policy/API/Space panel and its opener")
if re.findall(r"\bglobalThis\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=(?!=)", shortcut) != ["LCLTSpaceShortcut"]:
    errors.append("Shortcut may publish only the bounded shared panel opener")
for pattern in (
    r"\.\s*(?:storage|tabs|cookies|webRequest|onMessage|onInstalled|onStartup)\b",
    r"\b(?:setTimeout|setInterval)\s*\(",
    r"\.\s*(?:preview|run|trashBatch|moveFailedFile|createFailureFolder|sendMessage|connect)\s*\(",
    r"\b(?:allFrames|frameIds|world|injectImmediately)\s*:",
    r"\btarget\s*[.\[]",
    r"\bdocument\s*\.",
):
    if re.search(pattern, shortcut):
        errors.append(f"Shortcut must not persist, scan, mutate, message, follow tabs, or widen injection: {pattern}")

for contract in (
    "url.origin === 'https://chatgpt.com'", "url.pathname === '/space'",
    "resumeAuthority:false", "policy.validateTargetRefresh(", "policy.validateBatch(",
    "client.refreshIds(", "client.inventory(", "client.trashBatch(",
    "completionVerified:phase==='COMPLETED'", "phase!=='PREVIEW'", "event.isTrusted",
    "attachShadow({mode:'closed'})", "navigator.locks.request(", "ifAvailable:true",
):
    if contract not in space_sweep:
        errors.append(f"missing automatic Space scope/protection/authorization contract: {contract}")

expected_api_paths = {
    "SESSION_PATH": "/api/auth/session",
    "LIST_PATH": "/backend-api/files/library",
    "TRASH_PATH": "/backend-api/files/library/files/delete-batch",
    "FOLDER_LIST_PATH": "/backend-api/files/library/nodes",
    "FOLDER_PATH": "/backend-api/files/library/directories/path",
    "FOLDER_CREATE_PATH": "/backend-api/files/library/directories",
    "FOLDER_SHARING_PATH": "/backend-api/files/library/sharing-badges",
}
path_names = "|".join(expected_api_paths)
actual_api_paths = re.findall(r"const\s+(" + path_names + r")\s*=\s*['\"]([^'\"]+)['\"]", space_api)
if len(actual_api_paths) != len(expected_api_paths) or dict(actual_api_paths) != expected_api_paths:
    errors.append("Space API paths must be exactly session, inventory, soft-trash, native folder listing/root/creation, and read-only sharing badges")
expected_api_methods = {
    "SESSION_PATH": "GET", "LIST_PATH": "POST", "TRASH_PATH": "POST",
    "FOLDER_LIST_PATH": "GET", "FOLDER_PATH": "GET", "FOLDER_CREATE_PATH": "POST",
    "FOLDER_SHARING_PATH": "POST",
}
allowed_literal = re.search(r"\bconst\s+ALLOWED\s*=\s*new\s+Map\s*\(\s*(\[[^;]+?\])\s*\)\s*;", space_api)
pair_pattern = r"\[\s*([A-Z][A-Z_]*)\s*,\s*(['\"])(GET|POST|PATCH|DELETE)\2\s*\]"
allowed_pairs = re.findall(pair_pattern, allowed_literal.group(1)) if allowed_literal else []
allowed_remainder = re.sub(pair_pattern, "", allowed_literal.group(1)) if allowed_literal else "invalid"
if len(allowed_pairs) != len(expected_api_methods) or \
        {name: method for name, _, method in allowed_pairs} != expected_api_methods or \
        not re.fullmatch(r"[\s,\[\]]*", allowed_remainder):
    errors.append("Space API static method/path allowlist must contain only the exact seven native operations")

def compact_js(value):
    return re.sub(r"\s+", "", value)

for contract in (
    r"const allowedMove = method === 'PATCH' && /^\/backend-api\/files\/library\/files\/libfile_[0-9a-f]{32}\/move$/.test(path);",
    r"const shareRead = method === 'GET' && /^\/backend-api\/files\/library\/directories\/(?:libdir_)?[a-f0-9]{32}\/(sharing-state|shares|effective-access)$/i.exec(path);",
    r"const fileRead = method === 'GET' && /^\/backend-api\/files\/library\/files\/libfile_[0-9a-f]{32}(?:\/node)?$/.test(path);",
    "if (ALLOWED.get(path) !== method && !allowedMove && !shareRead && !fileRead)",
    r"const shareCursor = shareRead && shareRead[1] === 'shares' && /^cursor=[^&=]{1,12288}$/.test(query);",
    r"if (query && (method !== 'GET' || (path !== FOLDER_LIST_PATH && !shareCursor && !(path === FOLDER_PATH && /^directory_id=(?:libdir_)?[a-f0-9]{32}$/i.test(query)))))",
    "const url = ORIGIN + path + (query ? `?${query}` : '');",
    "`/backend-api/files/library/files/${record.id}/move`",
    "const FAILURE_FOLDER_NAME = 'Space Trimmer — Failed Trash Moves';",
    "const query=new URLSearchParams({entry_surface:'spaces',include_hidden_files:'false',include_files:'false',include_provider_roots:'false',include_sites:'false',defer_sharing_badges:'false'});",
    "request(FOLDER_PATH,'GET',undefined,current.token,signal,current.accountHeader)",
    "if (folder.access_kind==null || folder.parent_directory_id===undefined)",
    "const pathQuery=new URLSearchParams({directory_id:folder.id});",
    "request(FOLDER_PATH,'GET',undefined,current.token,signal,current.accountHeader,pathQuery.toString())",
    "const pathItems=lineage?.items;", "const leaf=pathItems?.[1];",
    "!Array.isArray(pathItems) || pathItems.length!==2",
    "pathItems[0]?.id!==rootId || pathItems[0]?.is_root!==true",
    "leaf?.id!==folder.id || leaf.is_root===true || leaf.access_kind!=='owned'",
    "(leaf.parent_directory_id!=null && leaf.parent_directory_id!==rootId)",
    "(leaf.name!==undefined && leaf.name!==FAILURE_FOLDER_NAME)",
    "leaf.shared_by!=null || leaf.direct_share_id!=null || leaf.has_opened_shared_membership===true",
    "(leaf.is_shared!=null && leaf.is_shared!==false) || leaf.trashed_at!=null",
    "(leaf.library_provider!=null && leaf.library_provider!=='native')",
    "(leaf.provider!=null && leaf.provider!=='native') || leaf.saved_entity!=null",
    "!Array.isArray(result?.items) || !(result.cursor==null || typeof result.cursor==='string' && result.cursor.length>0 && result.cursor.length<=4096) || (result.cursor==null && result.has_more!==undefined && result.has_more!==false)",
    "if (result.cursor==null)", "if (seen.has(result.cursor)) break;",
    "for (let page=0;page<100;page++)",
    "!object(data) || !Array.isArray(data.items) || !Object.prototype.hasOwnProperty.call(data, 'cursor') || !(data.cursor === null || (typeof data.cursor === 'string' && data.cursor.length > 0 && data.cursor.length <= 65536))",
    "request(FOLDER_CREATE_PATH,'POST',{name:FAILURE_FOLDER_NAME,parent_directory_id:null},current.token,undefined,current.accountHeader)",
    "request(FOLDER_SHARING_PATH,'POST',{items:[{kind:'directory',id:folder.id}]},current.token,signal,current.accountHeader)",
    "auth = {token:session.accessToken, accountHeader, userId, expiresAtMs:strictTimestamp(session.expires)};",
    "const prefix=`/backend-api/files/library/directories/${folderId}`;",
    "const matchesResource=resource=>resource?.resource_type==='library_folder' && resource.resource_id===folderId;",
    "const isUser=principal=>principal?.principal_type==='user' && principal.principal_id===current.userId;",
    "request(`${prefix}/sharing-state`,'GET',undefined,current.token,signal,current.accountHeader)",
    "!matchesResource(state?.resource) || !isUser(state.owner?.principal) || !isUser(state.viewer?.principal) || state.link_access!=='collaborators_only'",
    "for (let page=0;page<20;page++)",
    "const query=cursor===null ? '' : new URLSearchParams({cursor}).toString();",
    "request(`${prefix}/shares`,'GET',undefined,current.token,signal,current.accountHeader,query)",
    "!matchesResource(shares?.resource) || !isUser(shares.owner) || !Array.isArray(shares.shares) || shares.shares.length!==0",
    "if (shares.next_cursor==null)", "cursor=shares.next_cursor;",
    "typeof cursor!=='string' || !cursor.length || cursor.length>4096 || seen.has(cursor)",
    "request(`${prefix}/effective-access`,'GET',undefined,current.token,signal,current.accountHeader)",
    "!matchesResource(effective?.resource) || !isUser(effective.owner) || effective.complete!==true || !Array.isArray(effective.collaborators) || !effective.collaborators.every(entry=>isUser(entry?.principal))",
    "await verifyPrivateFolder(folder.id,current,signal);",
    "deleteFields(record);",
    "const destination=failureFolder;",
    "const refreshed=await refreshIds([record.id],{signal});",
    "before.metadataFingerprint!==record.metadataFingerprint",
    "const verification=await getAuth(signal,true);",
    "request(`/backend-api/files/library/files/${record.id}`,'GET',undefined,verification.token,signal,verification.accountHeader)",
    "if (error.status!==404) throw error;",
    "request(`/backend-api/files/library/files/${record.id}/node`,'GET',undefined,verification.token,signal,verification.accountHeader)",
    "node?.kind!=='file' || node.trashed_at!==null || (node.file_name!==undefined && node.name!==undefined && node.file_name!==node.name)",
    "detail={...node,file_name:node.file_name===undefined ? node.name : node.file_name};",
    "detail?.parent_directory_id!==undefined && detail.directory_id!==undefined && detail.parent_directory_id!==detail.directory_id",
    "const {record:after}=normalizeItem(detail?.parent_directory_id===undefined ? detail : {...detail,directory_id:detail.parent_directory_id},false);",
    "!after?.supported || after.id!==record.id || after.fileId!==record.fileId",
    "after.fileName!==record.fileName", "after.sizeBytes!==record.sizeBytes",
    "(folder.access_kind!=null && folder.access_kind!=='owned')", "let isShared=folder.is_shared;",
    "(folder.parent_directory_id!=null && folder.parent_directory_id!==rootId)",
    "if (isShared==null)", "const items=badges?.items;",
    "!Array.isArray(items) || items.length!==1 || items[0]?.kind!=='directory' || items[0]?.id!==folder.id",
    "isShared=items[0].is_shared;", "if (isShared!==false)",
    "for (let reread=0;created!==undefined && folderId===null && reread<2;reread++)",
    "folder.shared_by!=null", "folder.direct_share_id!=null",
    "folder.has_opened_shared_membership===true",
    "response?.success!==true", "after.directoryId!==destination",
    "const FOLDER_VERIFICATION_DELAYS_MS = [0,1000,3000,7000,15000,30000,60000];",
    "for (const delayMs of FOLDER_VERIFICATION_DELAYS_MS.slice(1))",
    "if (nodeError.status===404) return false;",
):
    if compact_js(contract) not in compact_js(space_api):
        errors.append(f"missing exact native folder transport boundary: {contract}")
metadata_read_calls = re.findall(r"\brequest\(\x60/backend-api/files/library/files/\$\{record\.id\}\x60\s*,", space_api)
node_read_calls = re.findall(r"\brequest\(\x60/backend-api/files/library/files/\$\{record\.id\}/node\x60\s*,", space_api)
verification_function = re.search(r"async\s+function\s+verifyFailedFileMove\([\s\S]*?(?=\n    async\s+function\s+(?:verifyAcceptedFolderMoves|moveFailedFile)\()", space_api)
batch_verification_function = re.search(r"async\s+function\s+verifyAcceptedFolderMoves\([\s\S]*?(?=\n    async\s+function\s+moveFailedFile\()", space_api)
move_function = re.search(r"async\s+function\s+moveFailedFile\([\s\S]*?\n    function\s+deleteFields\(", space_api)
if len(metadata_read_calls) != 1 or len(node_read_calls) != 1 or not verification_function or \
        len(re.findall(r"\brequest\(\x60/backend-api/files/library/files/\$\{record\.id\}\x60\s*,", verification_function.group(0))) != 1:
    errors.append("Exact native file metadata GET must remain limited to accepted Moves from this client")
node_fallback = re.search(
    r"try\s*\{\s*detail\s*=\s*await\s+request\(\x60/backend-api/files/library/files/\$\{record\.id\}\x60\s*,\s*'GET'\s*,\s*undefined\s*,\s*verification\.token\s*,\s*signal\s*,\s*verification\.accountHeader\s*\)\s*;\s*\}\s*catch\s*\(\s*error\s*\)\s*\{\s*if\s*\(\s*error\.status\s*!==\s*404\s*\)\s*throw\s+error\s*;([\s\S]*?)detail\s*=\s*\{\.\.\.node\s*,\s*file_name\s*:\s*node\.file_name\s*===\s*undefined\s*\?\s*node\.name\s*:\s*node\.file_name\s*\}\s*;\s*\}",
    verification_function.group(0) if verification_function else "",
)
if not node_fallback or len(re.findall(r"\brequest\(\x60/backend-api/files/library/files/\$\{record\.id\}/node\x60\s*,", node_fallback.group(1))) != 1:
    errors.append("The same file's native node GET must be a 404-only post-Move metadata fallback with unchanged account identity")
move_source = compact_js(move_function.group(0)) if move_function else ""
postflight_order = [move_source.find(compact_js(part)) for part in (
    "request(`/backend-api/files/library/files/${record.id}/move`,'PATCH'",
    "if (response?.success!==true) throw failure('SPACE_API_FOLDER_MOVE_RECEIPT'",
    "acceptedFolderMoves.set(record.id,{record,destination});",
    "if (await verifyFailedFileMove(record,{signal})) return 'moved';",
    "if (deferVerification) return 'accepted';",
)]
verification_source = compact_js(verification_function.group(0)) if verification_function else ""
verification_order = [verification_source.find(compact_js(part)) for part in (
    "acceptedFolderMoves.get(record?.id)",
    "if (!accepted || accepted.record!==record || accepted.destination!==failureFolder)",
    "const verification=await getAuth(signal,true);",
    "detail=await request(`/backend-api/files/library/files/${record.id}`,'GET'",
    "if (error.status!==404) throw error;",
    "node=await request(`/backend-api/files/library/files/${record.id}/node`,'GET'",
    "const {record:after}=normalizeItem(",
    "after.directoryId!==destination",
    "acceptedFolderMoves.delete(record.id);",
    "throw folderMoveError(error,failureStage,true);",
)]
if any(-1 in order or order != sorted(set(order)) for order in (postflight_order, verification_order)) or \
        "error.folderMoveUncertain=true;" not in compact_js(space_api):
    errors.append("Exact metadata verification must require a confirmed Move in this client and fresh account check, with uncertainty preserved on failure")
batch_source = compact_js(batch_verification_function.group(0)) if batch_verification_function else ""
batch_contracts = (
    "if (!Array.isArray(records) || records.length>10000)",
    "if (!records.length) return Object.freeze([]);",
    "const destination=failureFolder,accepted=new Map();",
    "const entry=acceptedFolderMoves.get(record?.id);",
    "if (!destination || !entry || entry.record!==record || entry.destination!==destination || accepted.has(record.id))",
    "deleteFields(record);", "accepted.set(record.id,entry);",
    "const controller=new AbortController(),abort=()=>controller.abort();",
    "signal?.addEventListener('abort',abort,{once:true});", "if (signal?.aborted) controller.abort();",
    "const timeout=setTimeout(abort,120000),readSignal=controller.signal;",
    "await verifyPrivateFolder(destination,current,readSignal);",
    "for (let page=0;page<100;page++)",
    "const query=new URLSearchParams({entry_surface:'spaces',parent_directory_id:destination,include_files:'true',include_hidden_files:'false',include_saved_entities:'true',include_provider_roots:'false',include_sites:'false',include_folder_counts:'false',include_onedrive:'false',hydrate_folder_thumbnails:'false',defer_sharing_badges:'true'});",
    "request(FOLDER_LIST_PATH,'GET',undefined,current.token,readSignal,current.accountHeader,query.toString())",
    "!object(data) || !Array.isArray(data.items)",
    "typeof data.cursor==='string' && data.cursor.length>0 && data.cursor.length<=4096",
    "data.has_more!==undefined && (typeof data.has_more!=='boolean' || data.has_more!==(data.cursor!=null))",
    "['partial','hiddenPartial','partial_results'].some(key=>data[key]!==undefined && data[key]!==false)",
    "data.complete!==undefined && data.complete!==true", "nodes+=data.items.length;", "if (nodes>10000)",
    "!object(row) || typeof row.id!=='string' || !row.id || row.id.length>256",
    "const entry=accepted.get(row.id);", "if (!entry) continue;", "if (observed.has(row.id))",
    "observed.add(row.id);", "const record=entry.record;",
    "Object.prototype.hasOwnProperty.call(row,'directory_id') && row.directory_id!==undefined",
    "Object.prototype.hasOwnProperty.call(row,'parent_directory_id') && row.parent_directory_id!==undefined",
    "const name=row.file_name===undefined ? row.name : row.file_name;",
    "const parent=hasDirectory ? row.directory_id : row.parent_directory_id;",
    "row.kind!=='file' || row.id!==record.id || !nativeFileId(row.file_id) || row.file_id!==record.fileId",
    "typeof name!=='string' || name!==record.fileName || name.startsWith('.') || row.file_size_bytes!==record.sizeBytes",
    "row.file_name!==undefined && row.name!==undefined && row.file_name!==row.name",
    "(!hasDirectory && !hasParent) || (hasDirectory && hasParent && row.directory_id!==row.parent_directory_id) || parent!==destination",
    "row.access_kind!=='owned' || row.trashed_at!==null || row.is_root===true",
    "row.hide_from_file_search===true || (row.hide_from_file_search!=null && typeof row.hide_from_file_search!=='boolean')",
    "row.shared_by!=null || row.direct_share_id!=null || row.has_opened_shared_membership===true",
    "row.is_shared!=null && row.is_shared!==false", "row.provider!=null && row.provider!=='native'",
    "row.library_provider!=null && row.library_provider!=='native'", "!['ready','created','failed'].includes(row.state)",
    "NON_FILE_TYPES.has(row.library_artifact_type) || row.saved_entity!=null",
    "matched.add(row.id);", "if (data.cursor==null) { terminal=true;break; }",
    "if (cursors.has(data.cursor))", "cursors.add(data.cursor);cursor=data.cursor;", "await pause(readSignal);",
    "if (!terminal)", "await getAuth(readSignal,true);",
    "if (failureFolder!==destination || [...accepted].some(([id,entry])=>acceptedFolderMoves.get(id)!==entry))",
    "const confirmed=records.filter(record=>matched.has(record.id)).map(record=>record.id);",
    "for (const id of confirmed) acceptedFolderMoves.delete(id);", "return Object.freeze(confirmed);",
    "throw folderMoveError(error,failureStage,true);",
    "clearTimeout(timeout);signal?.removeEventListener('abort',abort);",
)
if any(compact_js(contract) not in batch_source for contract in batch_contracts):
    errors.append("Batched accepted-Move verification must preserve exact accepted identities, private destination, visible owned metadata, and finite listing bounds")
batch_order = [batch_source.find(compact_js(part)) for part in (
    "const entry=acceptedFolderMoves.get(record?.id);", "deleteFields(record);",
    "const current=await getAuth(readSignal,true);", "await verifyPrivateFolder(destination,current,readSignal);",
    "request(FOLDER_LIST_PATH,'GET'", "if (!terminal)", "failureStage='POST_MOVE_AUTH';await getAuth(readSignal,true);",
    "if (failureFolder!==destination", "for (const id of confirmed) acceptedFolderMoves.delete(id);",
    "return Object.freeze(confirmed);",
)]
batch_requests = re.findall(r"\brequest\s*\(", batch_verification_function.group(0) if batch_verification_function else "")
if -1 in batch_order or batch_order != sorted(set(batch_order)) or len(batch_requests) != 1 or \
        len(re.findall(r"\brequest\s*\(\s*FOLDER_LIST_PATH\s*,", space_api)) != 2 or \
        re.search(r"\bacceptedFolderMoves\.(?:set|clear)\s*\(", batch_source) or \
        len(re.findall(r"\bacceptedFolderMoves\.delete\s*\(", batch_source)) != 1 or \
        re.search(r"\b(?:normalizeItem|read|collect|inventory|refreshIds|trashBatch|moveFailedFile|createFailureFolder|findFailureFolder)\s*\(", batch_verification_function.group(0).split("{signal} = {}) {", 1)[-1] if batch_verification_function else ""):
    errors.append("Batched folder verification must be read-only and clear accepted IDs only after a complete exact-folder scan and fresh account check")
lineage_fallback = re.search(
    r"if\s*\(\s*folder\.access_kind\s*==\s*null\s*\|\|\s*folder\.parent_directory_id\s*===\s*undefined\s*\)\s*\{([\s\S]*?)\}\s*let\s+isShared\s*=\s*folder\.is_shared",
    space_api,
)
path_calls = re.findall(r"\brequest\s*\(\s*FOLDER_PATH\s*,", space_api)
if len(path_calls) != 2 or not lineage_fallback or \
        len(re.findall(r"\brequest\s*\(\s*FOLDER_PATH\s*,", lineage_fallback.group(1))) != 1:
    errors.append("Folder lineage must be read only for missing ownership/parent metadata and must verify the exact owned root child")
if re.search(r"\bpathQuery\.(?:set|append|delete|sort)\s*\(", space_api):
    errors.append("Exact folder lineage query must contain only its validated directory identity")
sharing_fallback = re.search(
    r"let\s+isShared\s*=\s*folder\.is_shared\s*;\s*if\s*\(\s*isShared\s*==\s*null\s*\)\s*\{([\s\S]*?)\}\s*if\s*\(\s*isShared\s*==\s*null\s*\)",
    space_api,
)
sharing_calls = re.findall(r"\brequest\s*\(\s*FOLDER_SHARING_PATH\s*,", space_api)
if len(sharing_calls) != 1 or not sharing_fallback or \
        len(re.findall(r"\brequest\s*\(\s*FOLDER_SHARING_PATH\s*,", sharing_fallback.group(1))) != 1:
    errors.append("Read-only sharing badges must be requested only for the exact folder's null/missing sharing metadata")
authoritative_fallback = re.search(
    r"if\s*\(\s*isShared\s*==\s*null\s*\)\s*\{[^{}]*\bawait\s+verifyPrivateFolder\(folder\.id\s*,\s*current\s*,\s*signal\)\s*;\s*\}\s*else\s+if\s*\(\s*isShared\s*!==\s*false\s*\)",
    space_api,
)
if not authoritative_fallback or len(re.findall(r"\bverifyPrivateFolder\s*\(", space_api)) != 3:
    errors.append("Owner-only sharing reads must stay within the exact-folder fallback and accepted-Move verification")
sharing_read_sites = re.findall(r"\brequest\(\x60\$\{prefix\}/([a-z-]+)\x60", space_api)
if sharing_read_sites != ["sharing-state", "shares", "effective-access"]:
    errors.append("Authoritative sharing fallback must make only the exact three read-only folder access requests")
if len(re.findall(r"\brequest\s*\(\s*FOLDER_CREATE_PATH\s*,", space_api)) != 1:
    errors.append("Native folder creation must have one request site; post-create reconciliation repeats only reads")
query_mutations = re.findall(r"\bquery\.(set|append|delete|sort)\s*\(([^;\n]*)\)", space_api)
if [(method, compact_js(arguments)) for method, arguments in query_mutations] != [("set", "'cursor',cursor"), ("set", "'cursor',cursor")]:
    errors.append("Native folder query may change only its bounded cursor; visibility/provider flags must stay fixed")
for contract in (
    "const ORIGIN = 'https://chatgpt.com'", "ALLOWED.get(path) !== method",
    "url.origin !== ORIGIN", "url.username || url.password || url.port",
    "credentials:'include'", "redirect:'error'", "cache:'no-store'",
    "response.redirected", "response.url !== url", "let auth = null, expectedIdentity = null",
    "expectedIdentity !== identity", "token:session.accessToken", "auth = null; expectedIdentity = null; disposed = true",
    "'Authorization':`Bearer ${token}`", "Never propagate a browser/network error that might contain request headers",
    "'ChatGPT-Account-Id':accountHeader",
    "Never resend it automatically", "index += 25", "NATIVE_SOFT_DELETE_PER_ID_RECEIPTS", "permanentDeletion:false",
):
    if contract not in space_api:
        errors.append(f"missing Space API origin/authentication/soft-trash contract: {contract}")
if len(re.findall(r"\bfetchImpl\s*\(", space_api)) != 1:
    errors.append("Space API must have exactly one guarded fetchImpl call")
if re.search(r"\bfetch\s*\(", space_api):
    errors.append("Space API must use only its guarded transport, not a direct fetch call")
for pattern in (
    r"\bconsole\s*\.", r"\b(?:browser|chrome)\s*\.", r"\bstorage\s*\.",
    r"\bdocument\s*\.", r"\b(?:postMessage|sendMessage)\s*\(",
):
    if re.search(pattern, space_api):
        errors.append(f"Space API must not persist, log, relay, or inspect page credentials: {pattern}")
client_exports = re.search(r"function dispose\([\s\S]*?return Object\.freeze\(\{([^{}]+)\}\)", space_api)
client_export_names = set(re.findall(r"\b\w+\b", client_exports.group(1))) if client_exports else set()
expected_client_exports = {"inventory", "refreshIds", "trashBatch", "findFailureFolder", "createFailureFolder", "verifyFailedFileMove", "verifyAcceptedFolderMoves", "moveFailedFile", "dispose"}
if client_export_names != expected_client_exports:
    errors.append("Space API client must export only bounded inventory, refresh, soft-trash, failure-folder lookup/creation, accepted-Move verification, exact failed-file Move, and disposal methods")
if re.findall(r"\bglobalThis\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=(?!=)", space_api) != ["LCLTSpaceAPI"]:
    errors.append("Space API may publish only its bounded client factory; private state must not escape globally")

for pattern in (
    r"\blocalStorage\b", r"\bnavigator\.credentials\b", r"\bAuthorization\b",
    r"\baccess_token\b", r"\brefresh_token\b", r"\bsetNativeAdapter\b",
):
    if re.search(pattern, space):
        errors.append(f"extension/space.js: forbidden credential access or replaceable deletion adapter: {pattern}")
for contract in (
    "version: '0.5.0'", "scope !== 'documents'", "preview.scope !== 'documents'",
    "preview.batch.length > 5", "Math.max(7, Math.ceil(requestedDays))",
    "scopeForUrl(location.href)", "function verifyRecord(", "function inspectTrashConfirmation(",
    "function assertBatchSelection(", "function verifyBatchInTrash(",
    "recoveryRequired", "ui.confirm.checked", "Reports grant no resume authority.",
):
    if contract not in space:
        errors.append(f"missing Space age/deletion boundary contract: {contract}")
space_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$]*(?:(?:\[[^\]\n]+\])|(?:\.[A-Za-z_$][A-Za-z0-9_$]*))*)\.click\s*\(", space)
expected_space_clicks = ["record.checkbox", "buttons[0]", "toolbar.deleteButton", "confirmation.deleteButton", "anchor", "ui.preview"]
if space_clicks != expected_space_clicks:
    errors.append(f"Space click receivers must be exactly {expected_space_clicks}; found {space_clicks}")


if manifest.get("action", {}).get("default_popup") != "popup.html":
    errors.append("action.default_popup must be popup.html")

popup_scripts = re.findall(r'<script\s+src=["\']([^"\']+)["\']', popup_html, re.I)
if popup_scripts != ["popup-bootstrap.js", "settings.js", "space_policy.js", "shortcut.js", "popup.js"]:
    errors.append(f"popup script order is invalid: {popup_scripts}")
for token in ("100vw", "100vh", "CanvasText", "Canvas", "GrayText", "color-mix("):
    if token in popup_css:
        errors.append(f"popup CSS contains Safari-incompatible token: {token}")
for contract in (
    "width: 392px", "height: 640px", "overflow: hidden", ".scroll-region",
    "overflow-y: auto", "@media (prefers-color-scheme: dark)",
    'html[data-popup-state="error"] [data-tab-panel="diagnostics"]',
):
    if contract not in popup_css:
        errors.append(f"missing bounded popup CSS contract: {contract}")
for contract in (
    'data-popup-state="loading"', 'id="boot-status"', 'data-tab-target="run"',
    'data-tab-target="settings"', 'data-tab-target="diagnostics"',
    'data-tab-panel="diagnostics"', 'id="runtime-diagnostic"',
):
    if contract not in popup_html:
        errors.append(f"missing static popup contract: {contract}")
for contract in (
    "globalThis.LCLTPopupBoot", "addEventListener('error'",
    "addEventListener('unhandledrejection'", "dataset.popupState = 'ready'",
    "dataset.popupState = 'error'",
):
    if contract not in popup_boot:
        errors.append(f"missing popup bootstrap contract: {contract}")
for contract in ("activateTab", "assertInterfaceNodes", "bootApi?.ready"):
    if contract not in popup:
        errors.append(f"missing popup runtime contract: {contract}")

for contract in (
    "settingsApi.spaceScopeForUrl(tab.url)", "spaceLaunchOptions(launchAction, value)",
    "launchAction !== 'OPEN_ONLY'", "args: [{ ageDays: 7, batchLimit: 5 }]",
    "files: ['space.js']", "globalThis.LocalChatGPTSpaceTrimmer.start(previewOptions)",
    "openAndStartButton.disabled = spaceMode ||",
    "globalThis.LCLTSpaceShortcut.open(tab, options, executeScript)", "settingsApi.SPACE_SWEEP_STORAGE_KEY",
    "options.retentionMode === 'KEEP_NEWEST' && scope !== 'all'",
    "options.retentionMode === 'AGE_DAYS' && scope !== 'documents'",
):
    if contract not in popup:
        errors.append(f"missing Space preview launch contract: {contract}")

for contract in (
    "keepCount: Object.freeze({ min: 1, max: 1000 })",
    "batchSize: Object.freeze({ min: 1, max: 100 })",
    "deleteMaxAttempts: Object.freeze({ min: 1, max: 10 })",
    "nativeErrorRetryMaxAttempts: Object.freeze({ min: 0, max: 10 })",
    "nativeErrorRetryPauseMs: Object.freeze({ min: 500, max: 30000 })",
    "clearMaxPasses: Object.freeze({ min: 1, max: 10 })",
    "maxBatchesPerRun: Object.freeze({ min: 0, max: 10000 })",
    "autoStartMode: 'MANUAL'",
    "reportDetail: 'REDACTED'",
    "LAUNCH_MAX_AGE_MS = 2 * 60 * 1000",
    "destructiveArmed && phraseMatches",
    "ARRIVAL_POLICIES = Object.freeze(['PROTECT_AND_CONTINUE', 'STOP'])",
    "arrivalPolicy: 'PROTECT_AND_CONTINUE'",
    "freezeStabilityRounds: 3",
):
    if contract not in settings:
        errors.append(f"missing settings contract: {contract}")

for contract in (
    "api.storage.local.get(key",
    "api.storage.local.set(object",
    "api.storage.local.remove(key",
    "installLaunchCarrier",
    "files: ['settings.js', 'scanner.js']",
    "confirmationPhrase.value.trim() !== settingsApi.confirmationPhrase(settings, libraryScope)",
    "!armDestructive.checked",
    "settingsApi.libraryScopeForUrl(rawUrl)",
    "settingsApi.SPACE_DOCUMENTS_URL",
):
    if contract not in popup:
        errors.append(f"missing popup contract: {contract}")

for contract in (
    'data-page-table-selectable-row="true"',
    "nativeIdPrefix: 'libfile_'",
    "keepCount: USER_SETTINGS.keepCount",
    "batchSize: USER_SETTINGS.batchSize",
    "deleteMaxAttempts: USER_SETTINGS.deleteMaxAttempts",
    "nativeErrorRetryMaxAttempts: USER_SETTINGS.nativeErrorRetryMaxAttempts",
    "nativeErrorRetryPauseMs: USER_SETTINGS.nativeErrorRetryPauseMs",
    "clearMaxPasses: USER_SETTINGS.clearMaxPasses",
    "maxBatchesPerRun: USER_SETTINGS.maxBatchesPerRun",
    "firstNTimeoutMs: USER_SETTINGS.firstNTimeoutMs",
    "deleteNoProgressMs: USER_SETTINGS.deleteNoProgressMs",
    "deleteAttemptTimeoutMs: USER_SETTINGS.deleteAttemptTimeoutMs",
    "artifact-checkbox-bridge-",
    "page-table-toolbar-shell",
    "findUniqueToolbarDeleteControl",
    "findUniqueConfirmationDeleteControl",
    "confirmationInspection",
    "clickBoundedNativeRetry",
    "authoritativeBatchPresence",
    "deletionTableHealth",
    "deepQueryAll",
    "controlAssociationMode",
    "waitForNativeDeleteResponse",
    "nativeInitialResponseTimeoutMs",
    "delayedDialogRecovery",
    "recoveryRequired",
    "verifyProtectedSet",
    "assertProtectedNotSelected",
    "state.protectedRecords.length === CONFIG.keepCount",
    "CONFIG.maxBatchesPerRun > 0 && state.runBatchCount >= CONFIG.maxBatchesPerRun",
    "state.phase = 'COMPLETE_BATCH_LIMIT'",
    "permanentDeletionCodePresent: false",
    "directOpenAIRequestCodePresent: false",
    "function redactedReportValue(value, key = '')",
    "carrier.remove();",
    "applyLaunchContext(launchContext)",
    "configurable-delete-report/v0.4.4",
    "collectStableTopN",
    "collectProtectedEnvelope",
    "analyzeProtectedEnvelope",
    "protectedBoundaryRule",
    "arrivalPolicy: USER_SETTINGS.arrivalPolicy",
):
    if contract not in scanner:
        errors.append(f"missing scanner contract: {contract}")

if "lbifile_" in scanner:
    errors.append("incorrect identity prefix lbifile_ is forbidden")
if "mode === 'REPEAT' && !state.firstBatchVerified" in scanner:
    errors.append("repeated mode must not require a pilot batch")
if ".storage.sync" in settings + popup + scanner:
    errors.append("settings must remain in local extension storage")
if "Delete forever" in scanner:
    errors.append("Delete forever automation/text is forbidden in executable scanner")
if re.search(r"file-row-actions-[^\n]*\.click", scanner):
    errors.append("row-action-menu click authority is forbidden")

for contract in (
    'main [data-testid="page-table-background"]',
    "normalizeSpace(children[0].textContent) !== 'Failed to load files.'",
    "assertLibraryLoadRecoveryAllowed();",
    "fresh[0].element !== clearControls[0].element",
    "libraryLoadRetryMaxAttempts: 3",
    "prepareBatchWithListingRecovery",
):
    if contract not in scanner:
        errors.append(f"missing narrow native listing recovery contract: {contract}")

for contract in (
    "assertPreparedSelectionSafe(ids)",
    "preparedSelectionMaxPasses: 3",
    "preparedSelectionStableMs: 500",
    "if (!state.currentBatchDeleteInvoked && presence.absent.length)",
    "state.preparedSelectionReconciliations",
):
    if contract not in scanner:
        errors.append(f"missing exact prepared-selection contract: {contract}")

scanner_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.click\s*\(", scanner)
expected_scanner_clicks = ["bridge", "listingRetryButton", "listingClearButton", "nativeRetry.nativeRetryButton", "toolbarDeleteButton", "confirmation.confirmationDeleteButton", "candidate.button", "chooser.cancelButton", "moveMenuButton", "folderButton", "chooser.submitButton", "ui.download"]
if scanner_clicks != expected_scanner_clicks:
    errors.append(f"scanner click receivers must be exactly {expected_scanner_clicks}; found {scanner_clicks}")

# Popup clicks are limited to local import/export controls, not ChatGPT page controls.
popup_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.click\s*\(", popup)
if popup_clicks != ["link", "importFile"]:
    errors.append(f"unexpected popup click receivers: {popup_clicks}")

if errors:
    print("FAIL: static audit rejected the bundle")
    for error in errors:
        print(f" - {error}")
    raise SystemExit(1)

print("PASS: manifest authority is limited to activeTab + scripting + local settings storage")
print("PASS: no persistent host access, content script, or remote executable resource; one preview-only keyboard-launch worker")
print("PASS: Space API transport is limited to exact same-origin session, inventory, soft-trash, native folder paths, and an exact-file Move PATCH")
print("PASS: authentication remains private and ephemeral; the API has no logging, credential storage, or message relay")
print("PASS: settings and auto-start authorization are bounded; destructive arming is one-launch-only")
print("PASS: Safari popup uses bounded geometry, explicit colors, internal scrolling, static fallback, and boot diagnostics")
print("PASS: page click authority is exact row selection + native toolbar Delete + exact dialog Delete + bounded exact Try again + verified residual-dialog Cancel + exact failed-ID Move chooser")
print("PASS: legacy reports default to redacted local JSON; permanent deletion remains outside the extension")

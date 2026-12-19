#!/usr/bin/env python3
"""Builds and signs the "Handoff" iOS Share Sheet shortcut.

  python3 scripts/generate-shortcut.py          -> public/shortcut/handoff-to-pc.shortcut
  python3 scripts/generate-shortcut.py --dev    -> public/shortcut/handoff-to-pc-dev.shortcut (tunnel host)

The install page downloads it as "Handoff.shortcut" (via the link's download attribute).
The main install button links to an iCloud copy instead: after changing the shortcut, add the new
file to the Shortcuts app, share it as an iCloud link, and update the link in public/shortcut/index.html.

Links and text are sent as JSON (they arrive as shareable text on the computer). Without this,
iOS coerces a shared link into a file by downloading the web page, so the computer got an .html file.
Photos, videos and documents are uploaded as files.
"""
import os
import plistlib
import uuid
import subprocess
import sys

DEV = "--dev" in sys.argv

# The Shortcut's permanent address: worker/index.js forwards it to the backend, so the backend can move without
# anyone reinstalling. (Shortcuts installed before December 2026 call the old Tokyo project's function directly.)
# The dev tunnel serves public/ without the Worker, so the dev Shortcut calls the function itself.
ENDPOINT = (
    "https://ttcvyqpydbdqeqtwckod.supabase.co/functions/v1/shortcut-upload?host=tunnel.handoffdrop.app"
    if DEV
    else "https://handoffdrop.app/api/shortcut"
)


def endpoint(step=None):
    if not step:
        return ENDPOINT
    return f"{ENDPOINT}{'&' if '?' in ENDPOINT else '?'}step={step}"

ICON_COLOR = 4271458815 if DEV else 431817727  # Orange (#ea580c) for Dev, Emerald (#15803d) for prod
UNSIGNED_PATH = "scratch/handoff_dev_unsigned.shortcut" if DEV else "scratch/handoff_unsigned.shortcut"
SIGNED_PATH = "public/shortcut/handoff-to-pc-dev.shortcut" if DEV else "public/shortcut/handoff-to-pc.shortcut"

SHORTCUT_INPUT = {"Value": {"Type": "ExtensionInput"}, "WFSerializationType": "WFTextTokenAttachment"}


def output_of(uuid, name):
    return {
        "Value": {"Type": "ActionOutput", "OutputUUID": uuid, "OutputName": name},
        "WFSerializationType": "WFTextTokenAttachment",
    }


def variable_text(uuid, name="Dictionary Value"):
    """A text field filled in from an earlier action's output (here: a URL handed back by the server)."""
    return {
        "Value": {
            "string": "￼",
            "attachmentsByRange": {"{0, 1}": {"Type": "ActionOutput", "OutputUUID": uuid, "OutputName": name}},
        },
        "WFSerializationType": "WFTextTokenString",
    }


def get_value(uuid, key, from_uuid):
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.getvalueforkey",
        "WFWorkflowActionParameters": {
            "UUID": uuid,
            "WFDictionaryKey": key,
            # Same shape as the redirectUrl lookup below; the {"Type": "Variable"} wrapper is only for If conditions
            "WFInput": output_of(from_uuid, "Contents of URL"),
        },
    }


def if_type_is(group, type_name):
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
        "WFWorkflowActionParameters": {
            "GroupingIdentifier": group,
            "WFControlFlowMode": 0,
            "WFCondition": 4,  # "is"
            "WFConditionalActionString": type_name,
            "WFInput": {"Type": "Variable", "Variable": output_of("GET_TYPE", "Type")},
        },
    }


def otherwise(group):
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
        "WFWorkflowActionParameters": {"GroupingIdentifier": group, "WFControlFlowMode": 1},
    }


def end_if(group, uuid):
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
        "WFWorkflowActionParameters": {"GroupingIdentifier": group, "WFControlFlowMode": 2, "UUID": uuid},
    }


def post_json(uuid, key):
    """POST {"<key>": <Shortcut Input as text>} — a URL becomes its address, not a downloaded page."""
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
        "WFWorkflowActionParameters": {
            "UUID": uuid,
            "WFURL": endpoint(),
            "WFHTTPMethod": "POST",
            "WFHTTPBodyType": "JSON",
            "WFJSONValues": {
                "Value": {
                    "WFDictionaryFieldValueItems": [
                        {
                            "WFItemType": 0,  # Text
                            "WFKey": {"Value": {"string": key}, "WFSerializationType": "WFTextTokenString"},
                            "WFValue": {
                                "Value": {
                                    "string": "￼",
                                    "attachmentsByRange": {"{0, 1}": {"Type": "ExtensionInput"}},
                                },
                                "WFSerializationType": "WFTextTokenString",
                            },
                        }
                    ]
                },
                "WFSerializationType": "WFDictionaryFieldValue",
            },
        },
    }


def upload_file():
    """Files go in three steps so they skip the ~100 MB request limit of the handoffdrop.app address:
    ask for an upload link, PUT the file straight to storage, then say it's done (which returns redirectUrl)."""
    return [
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
            "WFWorkflowActionParameters": {"UUID": "START_UPLOAD", "WFURL": endpoint("start"), "WFHTTPMethod": "POST"},
        },
        get_value("GET_UPLOAD_URL", "uploadUrl", "START_UPLOAD"),
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
            "WFWorkflowActionParameters": {
                "UUID": "PUT_FILE",
                "WFURL": variable_text("GET_UPLOAD_URL"),
                "WFHTTPMethod": "PUT",
                "WFHTTPBodyType": "File",
                "WFRequestVariable": SHORTCUT_INPUT,
            },
        },
        get_value("GET_FINISH_URL", "finishUrl", "START_UPLOAD"),
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
            "WFWorkflowActionParameters": {
                "UUID": "FINISH_UPLOAD",
                "WFURL": variable_text("GET_FINISH_URL"),
                "WFHTTPMethod": "POST",
            },
        },
    ]


shortcut_data = {
    "WFWorkflowClientVersion": "2607.1",
    "WFWorkflowClientRelease": "3.0",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowTypes": ["ActionExtension"],
    "WFWorkflowInputContentItemClasses": [
        "WFImageContentItem",
        "WFGenericFileContentItem",
        "WFURLContentItem",
        "WFStringContentItem",
        "WFAVAssetContentItem",
    ],
    "WFWorkflowIcon": {
        "WFWorkflowIconGlyphNumber": 59708,
        "WFWorkflowIconStartColor": ICON_COLOR,
    },
    "WFWorkflowActions": [
        # 1. What was shared? (URL / Text / Image / File ...)
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.getitemtype",
            "WFWorkflowActionParameters": {"UUID": "GET_TYPE", "WFInput": SHORTCUT_INPUT},
        },
        # 2. Links -> JSON {"url"}; text -> JSON {"text"}; everything else -> file upload
        if_type_is("IS_URL", "URL"),
        post_json("SEND_LINK", "url"),
        otherwise("IS_URL"),
        if_type_is("IS_TEXT", "Text"),
        post_json("SEND_TEXT", "text"),
        otherwise("IS_TEXT"),
        *upload_file(),
        end_if("IS_TEXT", "END_IS_TEXT"),
        end_if("IS_URL", "END_IS_URL"),
        # 3. Extract redirectUrl from whichever request ran
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.getvalueforkey",
            "WFWorkflowActionParameters": {
                "UUID": "GET_REDIRECT_URL",
                "WFDictionaryKey": "redirectUrl",
                "WFInput": output_of("END_IS_URL", "If Result"),
            },
        },
        # 4. Open it (claims the room from localStorage or shows the QR code)
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.openurl",
            "WFWorkflowActionParameters": {"WFInput": output_of("GET_REDIRECT_URL", "Dictionary Value")},
        },
    ],
}



def with_real_uuids(node):
    """The readable IDs above (e.g. "GET_UPLOAD_URL") become real UUIDs, always the same for the same name.
    iOS needs real ones: a reference inside a text field (like the upload URL) is dropped otherwise,
    which shows up as "No URL Specified"."""
    if isinstance(node, dict):
        return {
            k: str(uuid.uuid5(uuid.NAMESPACE_URL, f"handoff-shortcut/{v}")).upper()
            if k in ("UUID", "OutputUUID", "GroupingIdentifier") and isinstance(v, str)
            else with_real_uuids(v)
            for k, v in node.items()
        }
    if isinstance(node, list):
        return [with_real_uuids(v) for v in node]
    return node


shortcut_data = with_real_uuids(shortcut_data)

os.makedirs("public/shortcut", exist_ok=True)
os.makedirs("scratch", exist_ok=True)

with open(UNSIGNED_PATH, "wb") as f:
    plistlib.dump(shortcut_data, f, fmt=plistlib.FMT_BINARY)

res = subprocess.run(
    ["shortcuts", "sign", "--mode", "anyone", "--input", UNSIGNED_PATH, "--output", SIGNED_PATH],
    capture_output=True,
    text=True,
)

if res.returncode == 0:
    print("SUCCESS: Signed shortcut created at:", SIGNED_PATH)
else:
    print("FAILED with code:", res.returncode)
    print("Stderr:", res.stderr)
    sys.exit(1)

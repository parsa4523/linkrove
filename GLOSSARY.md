# Bookmark

Bookmark is a cross-browser bookmark manager: a desktop app that mirrors bookmarks from connected browsers, lets the user organize them, and syncs edits back.

## Language

**Bookmark**: A saved reference to a web page, storing its URL and title. _Avoid_: link, entry

**Collection**: A named group that can contain bookmarks and other collections, forming a tree. The project word everywhere — UI, code, and protocol; "folder" appears only when reading browser-native bookmark files. _Avoid_: folder, category, list

**Tag**: A flat label attached to bookmarks across collections; tags do not nest. _Avoid_: label, keyword

**Archived**: The hidden, restorable state of a bookmark or collection; archived items appear only in the Archived view. _Avoid_: trash, trashed, deleted

**Favorites**: Bookmarks the user has starred for quick access. _Avoid_: starred, pinned

**Library**: The main view of saved bookmarks, excluding Archived items. _Avoid_: home, all bookmarks

**Browser**: A specific browser profile connected to the app whose bookmarks sync into the Library. _Avoid_: device, client

#pragma once
// BitsMixer: the desktop's working copies and their owners (DOCUMENT.md, "The working
// copy" and "Security"). C++17.
//
// A working copy belongs to the document's id and its file's real path, the owner the link
// approvals have too (Links.h): the id is in the file, so every byte copy of a file (the
// Explorer's or the Finder's, a file sent and sent back, Save As) has the same one, and a working
// copy keyed by the id alone would be shared by them: opening the copy would delete the original's.
//
// - The name: "<doc id>-<16 hex digits>" for a document with a file (FNV-1a 64 of its owner path,
//   compared as the approvals compare paths: links::normcase), the id alone for one with no file
//   yet. The working copy is "<name>.bitsmixer.bineye", its note "<name>.json":
//   { "doc", "name", "path", "mark" }.
// - The owner path: the file's real path (links::realPath), or the path as given when it can't be
//   found (moved, or on a drive that's gone). A name with no file on disk is then looked for by
//   its note: a note of the same id naming the same path.
// - Old names (an older build's, "<doc id>.*" for every document): a note without "doc" that names
//   a file makes them that file's, renamed once (adoptOld). A note with no file stays the id's.
//   Nothing is deleted and nothing overwritten: a name already taken leaves the old one as it is.
#include <string>
#include <vector>

namespace bineye::bitsmixer::work {

extern const char* const kWorkExt; // ".bitsmixer.bineye"
extern const char* const kNoteExt; // ".json"

// The real path of a document's file, or the path as given when it can't be found; "" for ""
std::string ownerPath(const std::string& docFile);

// The name for an owner path already found (ownerPath): the id alone when it's ""
std::string nameOf(const std::string& docId, const std::string& owner);

// The name a working copy of (docId, docFile) has, made or found in `dir`: the computed one, or,
// when neither its working copy nor its note is there, the name of a note of the same id that names
// the same file (normcase)
std::string find(const std::string& dir, const std::string& docId, const std::string& docFile);

// A note's fields ("" when missing); false when the file isn't a JSON object. `mark`: what the
// document's file was (FileMark.h) when its unsaved changes began
struct Note {
    std::string doc, name, path, mark;
    bool hasDoc = false;
};
bool readNote(const std::string& file, Note& note);

// Writes a note whole (AtomicFile): { doc, name, path?, mark? }, those two only when set
bool writeNote(const std::string& file, const Note& note);

// The old names moved to their file's: what was moved (names without extension). The notes'
// temp files killed writers left go too (AtomicFile::sweep)
struct Adopted {
    std::string from, to;
    bool work = false; // a working copy moved with its note
};
std::vector<Adopted> adoptOld(const std::string& dir);

// Moves the working copy and note of (docId, fromFile) to (docId, toFile)'s name: Locate… (the
// session's file found elsewhere), and the unsaved edits opened without their file (toFile "").
// False, and nothing moved, when the target's working copy or note is there already
bool move(const std::string& dir, const std::string& docId, const std::string& fromFile,
          const std::string& toFile, std::string& error);

} // namespace bineye::bitsmixer::work

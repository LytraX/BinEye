#ifndef BINEYE_SAVE_NAME_H
#define BINEYE_SAVE_NAME_H

#include <string>

/**
 * The name a file is saved under, from the name in the save dialog and the ending its kind of file
 * has. The systems' dialogs know only what follows the last dot, so "x.bitsmixer.bineye" typed over
 * as "y" becomes "y.bineye" or "y" in some of them.
 */
namespace SaveName {

/**
 * `name` with `ending` ("bitsmixer.bineye", without the dot; empty leaves the name as it is). An
 * ending of BinEye's own, or a part of this one, gives its place to it. Another ending was typed on
 * purpose and stays: letters and digits after the last dot, with a letter among them, so that "v1.2"
 * has none.
 */
std::string complete(const std::string& name, const std::string& ending);

/** The same for the last part of a UTF-8 path */
std::string completePath(const std::string& path, const std::string& ending);

/**
 * The path a save dialog's answer is written to: completed, unless it's an existing file with an
 * ending of BinEye's own, "x.bineye" say. That one was picked, or typed whole, and the dialog asked
 * about it by this name
 */
std::string savedPath(const std::string& chosen, const std::string& ending);

/** The bytes of `name` before `ending` and its dot: all of it when it doesn't end so */
size_t stemLength(const std::string& name, const std::string& ending);

} // namespace SaveName

#endif

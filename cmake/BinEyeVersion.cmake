# The version of BinEye, read from package.json: the single source (scripts/set-version.mjs writes
# the other literal copies). Sets, in the caller's scope:
#
#   BINEYE_VERSION             the full string, 2.0.0 or 2.0.0-rc.1: file names and display
#   BINEYE_VERSION_NUMERIC     2.0.0: the numeric-only fields (MSIX, Info.plist, NSIS, VERSIONINFO)
#   VERSION_MAJOR/MINOR/PATCH  its parts (the templates in assets/ and src-bin/ use them)
#   BINEYE_VERSION_PRERELEASE  1 for a release candidate, else 0
#
# A release candidate has the numeric version of its release (it's never submitted to a store).
# Usable from a script (cmake -P) too.
function(bineye_read_version package_json)
  file(READ "${package_json}" _json)
  string(JSON _version GET "${_json}" version)
  if(NOT _version MATCHES "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-rc\\.([1-9][0-9]*))?$")
    message(FATAL_ERROR "${package_json}: version \"${_version}\" is not X.Y.Z or X.Y.Z-rc.N")
  endif()
  set(BINEYE_VERSION "${_version}" PARENT_SCOPE)
  set(VERSION_MAJOR "${CMAKE_MATCH_1}" PARENT_SCOPE)
  set(VERSION_MINOR "${CMAKE_MATCH_2}" PARENT_SCOPE)
  set(VERSION_PATCH "${CMAKE_MATCH_3}" PARENT_SCOPE)
  set(BINEYE_VERSION_NUMERIC "${CMAKE_MATCH_1}.${CMAKE_MATCH_2}.${CMAKE_MATCH_3}" PARENT_SCOPE)
  if(CMAKE_MATCH_4)
    set(BINEYE_VERSION_PRERELEASE 1 PARENT_SCOPE)
  else()
    set(BINEYE_VERSION_PRERELEASE 0 PARENT_SCOPE)
  endif()
endfunction()

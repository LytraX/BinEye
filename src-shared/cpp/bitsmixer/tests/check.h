#pragma once
// A small test harness: named checks, counted, with the failures printed
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <functional>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

struct Tally {
    int passed = 0;
    int failed = 0;

    bool check(bool ok, const std::string& what) {
        if (ok) {
            ++passed;
        } else {
            ++failed;
            std::printf("  FAIL %s\n", what.c_str());
            std::fflush(stdout);
        }
        return ok;
    }
};

using TestItem = std::function<void(const std::string&, const std::function<void()>&)>;

// The core's own tests (core_tests.cpp)
void runCoreTests(Tally& t, const std::string& spillRoot, const TestItem& item);
void runFormatTests(Tally& t);
// The trees' text slots, canonical template and edit runs (tree_tests.cpp)
void runTreeTests(Tally& t, const std::string& spillRoot);
// The tree ops timed on a JSON of `mib` MiB beside Format JSON (--bench-tree)
void runTreeBench(const std::string& spillRoot, uint64_t mib);
// Template's runs in steps, its bounds and its cache key (template_tests.cpp)
void runTemplateTests(Tally& t, const std::string& spillRoot);
// Template timed on a value of `mib` MiB and a 1 MiB template, with its longest slice
// (--bench-template)
void runTemplateBench(const std::string& spillRoot, uint64_t mib);
void runFormatCorpus(Tally& t, const std::string& manifest, bool timed);
// The format descriptions' language and interpreter (format_interp_tests.cpp): each parse goes to
// the report too, so the native and the WebAssembly runs must stop at the same place
void runFormatInterpTests(Tally& t, std::ofstream* report);
// Fields records (record format 8) from a seeded model (fields_tests.cpp): the accessors, Format
// JSON and JSONPath against the model; with BM_FIELDS_DUMP, each record and its model's values are
// written there for the TypeScript reader's check (scripts/bitsmixer/fields-agree.mjs)
void runFieldsTests(Tally& t);
// The built-in chains' vectors (chain_vectors.cpp): each run of the plan test-engine.mjs writes,
// an instance of its chain's graph form; its cases go to the report too
void runChainVectors(const std::string& planFile, const std::string& spillRoot,
                     std::ofstream* report, Tally& t);
// The graph scenarios (graph_tests.cpp), and the trimmed OpenSSL's algorithms
void runGraphScenarios(const std::string& opsDir, const std::string& only,
                       const std::string& spillRoot, std::ofstream* report, Tally& t,
                       const std::string& selected = "");
void runOpenSslChecks(std::ofstream* report, Tally& t);
void runEvaluatorUnitTests(Tally& t, const std::string& spillRoot, const TestItem& item);
// The document container (container_tests.cpp): its cases go to the report too
void runContainerTests(Tally& t, const std::string& spillRoot, const std::string& opsDir,
                       std::ofstream* report);
// The hosts' session (session_tests.cpp)
void runSessionTests(Tally& t, const std::string& spillRoot);
// The cover (engine/cover.h) against a model of random graphs, and the ways a value leaves a
// session (cover_tests.cpp)
void runCoverTests(Tally& t, const std::string& spillRoot);
// The secrets that a document keeps with a password (secrets_tests.cpp)
void runSecretsTests(Tally& t, const std::string& spillRoot, const std::string& opsDir);
// A session's writes of a value into a file (value_write_tests.cpp)
void runValueWriteTests(Tally& t, const std::string& spillRoot);
// The patched input (patch_tests.cpp): the vectors in tests/patch-vectors.json, found from the ops
// folder
void runPatchTests(Tally& t, const std::string& spillRoot, const std::string& opsDir);
// The text codecs (text_tests.cpp): src-shared/encodings/vectors.json, found from the ops folder;
// its cases go to the report too
void runTextTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// Unicode normalisation against the UCD's NormalizationTest.txt, found from the ops folder, and
// Normalise Unicode on its parts (normalize_tests.cpp); each part and form goes to the report
void runNormalizationTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// Detect encoding: its checks, and the corpus's table (--detect-report)
void runDetectTests(Tally& t, const std::string& opsDir);
void runDetectReport(const std::string& opsDir, const std::string& path);
void printDetect(const std::string& file);
void printMojibake(const std::string& file);
// The text ops' speed numbers (--bench-text <out.json>), never in CI
void runTextBench(const std::string& opsDir, const std::string& path);
// MurmurHash3's SMHasher verification values, through the op (fast_hash_tests.cpp)
void runFastHashTests(Tally& t, const std::string& only, std::ofstream* report);
// The hashes', checksums' and KDFs' speed (hash_bench.cpp)
void runHashBench(const std::string& path, uint64_t mib);
// The ciphers' and the post-quantum ops' speed (tests/cipher_bench.cpp)
void runCipherBench(const std::string& path, uint64_t mib);
// The format interpreter's speed (format_bench.cpp): Read PQ key's vectors under `opsDir`, and the
// PNG and ZIP test descriptions over files made there
void runFormatBench(const std::string& path, const std::string& opsDir);
// The compression ops', Entropy's, Byte frequency's and Strings' speed
// (tests/compress_bench.cpp)
void runCompressBench(const std::string& path, uint64_t mib);
// The image ops' speed (tests/image_bench.cpp); with a folder, Decode image's on its files alone
void runImageBench(const std::string& path, const std::string& folder);
void runArchiveBench(const std::string& path, uint64_t mib);
// 7z and RAR extracted from ropes cut at many places: the whole archive's outcome
void runArchiveCutTests(Tally& t, const std::string& opsDir);
// Parse media's reads on files of 1 GiB and a 20 MB JPEG (tests/media_tests.cpp), and
// their speed (--bench-media)
void runMediaTests(Tally& t, const std::string& opsDir);
// Decode image's runs one after another beside fresh ones, and what a step reads (image_tests.cpp)
void runImageTests(Tally& t, const std::string& opsDir);
// Encode animation read back by Decode image (animation_tests.cpp)
void runAnimationTests(Tally& t);
// Draw SVG in steps, cut, stopped, short of memory, and its curves by their formulas
// (svg_tests.cpp)
void runSvgTests(Tally& t, const std::string& opsDir);

// Read QR in steps, its progress, a cancel and what it keeps (qr_tests.cpp)
void runQrTests(Tally& t, const std::string& opsDir);
void runMediaBench(const std::string& path, const std::string& opsDir, uint64_t mib);
// The Check's comparing ops with Ignore case off and on (tests/check_bench.cpp)
void runCheckBench(const std::string& path, uint64_t mib);
// The line diff run in steps: the same answer, and a cancel between two steps of a search
// (tests/diff_tests.cpp)
void runDiffStepTests(Tally& t);
// The Diff monitor's ops on 100 MB texts and 2 GiB of bytes, one case a run (tests/diff_bench.cpp)
int runDiffBench(const std::string& path, const std::string& name, uint64_t (*peakRssBytes)());
// The regex engine (regex_tests.cpp): the templates, I-Regexp, replacement templates
void runRegexTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// Doubles as text and back (floats_tests.cpp): floats-vectors.json, and floats.h
// against std::to_chars and std::from_chars where they build; their speed (--bench-floats)
void runFloatsTests(Tally& t, const std::string& opsDir);
void runFloatsBench(const std::string& path);

// Passwords of characters and of words (password_tests.cpp): src-shared/password/vectors.json
void runPasswordTests(Tally& t, const std::string& opsDir);
// JSONPath against its compliance suite (jsonpath_tests.cpp): src-shared/jsonpath/cts/cts.json,
// found from the ops folder; its cases go to the report too
void runJsonPathTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// XPath 1.0 against its made vectors
void runXPathTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// Parse HTML and CSS selectors (html_tests.cpp): html5lib-tests' tokenizer, the tree
// construction's .dat files, the ranges, the CSS vectors; their cases go to the report too
void runHtmlTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// Parse YAML and Parse TOML against their formats' test suites (suite_tests.cpp):
// src-shared/yaml/test-suite and src-shared/toml/toml-test, found from the ops folder; their cases
// go to the report too
void runSuiteTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// The conversions (convert_tests.cpp): Format YAML's and Format TOML's quoting rules, and
// the round trips over JSONTestSuite, the YAML suite, toml-test and json5-tests; their cases go to
// the report too
void runConvertTests(Tally& t, const std::string& opsDir, std::ofstream* report);
// Lists and the run per item (lift_tests.cpp): the lifting rule generated from every
// op's vectors, and its edges; their cases go to the report too
// Chains at their sizes (chain_tests.cpp): the expanded limit, an edit inside a definition used
// 50 times; their times printed
void runChainTests(Tally& t, const std::string& spillRoot, std::ofstream* report);
// The rule on every `parts`th op's folder from `part`, so that parts can run side by side
void runLiftRule(Tally& t, const std::string& opsDir, const std::vector<std::string>& folders,
                 const std::string& spillRoot, std::ofstream* report, size_t part, size_t parts);
void runLiftEdges(Tally& t, const std::string& spillRoot, std::ofstream* report);
// The store and the evaluator from several threads (concurrency_tests.cpp)
void runConcurrencyTests(Tally& t, const std::string& spillRoot, int scale);

} // namespace bineye::bitsmixer::test

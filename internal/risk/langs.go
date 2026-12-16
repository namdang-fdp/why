// SPDX-License-Identifier: Apache-2.0

package risk

import (
	"path/filepath"
	"strings"
)

// Lang is how one language declares, asserts and skips a test. Matched as
// substrings of a line: half of a diff's removed lines will not lex alone.
type Lang struct {
	TestDecl, AssertNames, SkipNames []string
}

var js = &Lang{
	TestDecl:    []string{"it(\"", "it('", "it(`", "test(\"", "test('", "test(`"},
	AssertNames: []string{"expect(", "assert.", "chai.expect"},
	// `.only` switches every other test off; ` xit(` keeps its space or it matches `exit(`.
	SkipNames: []string{"it.skip", "test.skip", "describe.skip", " xit(", "xdescribe(", ".only("},
}

var shell = &Lang{TestDecl: []string{"@test "}, AssertNames: []string{"assert_", "refute_"}, SkipNames: []string{"skip "}}

// byExt is copied from lgtm's src/syntax/lang/*.zig.
var byExt = map[string]*Lang{
	"go": {TestDecl: []string{"*testing.T)", "*testing.F)"}, AssertNames: []string{"t.Error", "t.Fatal", "assert.", "require."}, SkipNames: []string{"t.Skip", "t.SkipNow"}},
	"js": js, "mjs": js, "cjs": js, "jsx": js, "ts": js, "tsx": js, "mts": js, "cts": js,
	"cpp": cpp, "cc": cpp, "cxx": cpp, "hpp": cpp, "hh": cpp, "hxx": cpp, "ipp": cpp, "tpp": cpp,
	"cs": csharp, "csx": csharp,
	"c": clang, "h": clang,
	"java": {TestDecl: []string{"@Test", "@ParameterizedTest", "@RepeatedTest", "@TestFactory", "@TestTemplate"}, AssertNames: []string{"assert"}, SkipNames: []string{"@Disabled", "@Ignore", "assumeTrue(", "assumeFalse(", "assumeThat(", "assumeNotNull("}},
	"lua":  lua, "rockspec": lua,
	"py": python, "pyi": python,
	"zig": zig, "zon": zig,
	"rs":    {TestDecl: []string{"#[test]", "#[tokio::test]"}, AssertNames: []string{"assert!", "assert_eq!", "assert_ne!"}, SkipNames: []string{"#[ignore]"}},
	"swift": {TestDecl: []string{"func test", "@Test"}, AssertNames: []string{"XCTAssert", "#expect("}, SkipNames: []string{"XCTSkip", "throw XCTSkip"}},
	"sh":    shell, "bash": shell, "zsh": shell, "ksh": shell, "mksh": shell, "ash": shell, "bats": shell,
}

var (
	cpp    = &Lang{TestDecl: []string{"TEST(", "TEST_F(", "TEST_P(", "TYPED_TEST(", "TEST_CASE(", "SCENARIO("}, AssertNames: []string{"EXPECT_", "ASSERT", "REQUIRE", "assert"}, SkipNames: []string{"GTEST_SKIP(", "DISABLED_", "SKIP("}}
	csharp = &Lang{TestDecl: []string{"[Fact]", "[Theory]", "[Test]", "[TestCase", "[TestMethod]"}, AssertNames: []string{"Assert", ".Should()"}, SkipNames: []string{"[Ignore", "Skip =", "Skip=", "Assert.Ignore("}}
	clang  = &Lang{TestDecl: []string{"START_TEST(", "void test_", "TEST_CASE(", "ZTEST("}, AssertNames: []string{"assert", "ASSERT"}, SkipNames: []string{"TEST_IGNORE", "skip_if(", ".disabled = true"}}
	lua    = &Lang{TestDecl: []string{"it(\"", "it('", "function test", "function Test"}, AssertNames: []string{"assert"}, SkipNames: []string{"pending(", "lu.skip(", "luaunit.skip("}}
	python = &Lang{TestDecl: []string{"def test_", "async def test_"}, AssertNames: []string{"assert ", "self.assert", "pytest.raises"}, SkipNames: []string{"@pytest.mark.skip", "@unittest.skip", "pytest.skip("}}
	zig    = &Lang{TestDecl: []string{"test \"", "test {"}, AssertNames: []string{"testing.expect", "std.debug.assert"}, SkipNames: []string{"error.SkipZigTest"}}
)

// ForPath is the language of path, or nil when it has no test vocabulary.
func ForPath(path string) *Lang {
	return byExt[strings.TrimPrefix(strings.ToLower(filepath.Ext(path)), ".")]
}

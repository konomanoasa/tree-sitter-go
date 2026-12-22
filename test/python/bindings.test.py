import unittest
from importlib.resources import files
from types import CapsuleType

import tree_sitter_go

from tree_sitter import Language, Parser, Query, QueryCursor


class BindingsTest(unittest.TestCase):
    def test_package_has_a_name_capture(self):
        capsule = tree_sitter_go.language()
        self.assertIsInstance(capsule, CapsuleType)
        language = Language(capsule)
        self.assertEqual(language.name, "go")
        source = b"package sample //demo"
        root = Parser(language).parse(source).root_node
        self.assertEqual(root.type, "source_file")
        self.assertEqual(root.text, source)
        self.assertFalse(root.has_error)
        package = files(tree_sitter_go)
        self.assertTrue(package.joinpath("binding.pyi").is_file())
        self.assertTrue(package.joinpath("py.typed").is_file())
        query = Query(language, tree_sitter_go.HIGHLIGHTS_QUERY)
        captures = QueryCursor(query).captures(root)
        self.assertEqual(
            [node.text for node in captures["module"]], [b"sample"]
        )
        self.assertEqual(
            [node.text for node in captures["comment"]], [b"//", b"demo"]
        )


if __name__ == "__main__":
    unittest.main()

"""Session validation must distinguish invalid credentials from an outage."""
import ast
import logging
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock


class HTTPError(Exception):
    def __init__(self, status_code, detail):
        self.status_code = status_code
        self.detail = detail


class InvalidToken(Exception):
    pass


class ExpiredToken(InvalidToken):
    pass


class AuthSessionTests(unittest.TestCase):
    def setUp(self):
        tree = ast.parse(Path(__file__).with_name('server.py').read_text())
        node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'get_current_user')
        self.jwt = SimpleNamespace(decode=MagicMock(return_value={'sub': '1'}),
                                   ExpiredSignatureError=ExpiredToken, InvalidTokenError=InvalidToken)
        self.db = MagicMock()
        self.cursor = self.db.return_value.__enter__.return_value.cursor.return_value
        self.cursor.fetchone.return_value = {'id': 1}
        scope = dict(jwt=self.jwt, get_db=self.db, logging=logging, SECRET_KEY='test', ALGORITHM='HS256',
                     HTTPException=HTTPError, HTTPAuthorizationCredentials=object,
                     Depends=lambda _: None, security=None)
        exec(compile(ast.Module(body=[node], type_ignores=[]), 'server.py', 'exec'), scope)
        self.validate = lambda: scope['get_current_user'](SimpleNamespace(credentials='token'))

    def test_valid_session(self):
        self.assertEqual(self.validate(), {'id': 1})

    def test_database_failure_is_retryable(self):
        self.db.side_effect = RuntimeError('database unavailable')
        with self.assertLogs(level='ERROR'), self.assertRaises(HTTPError) as error:
            self.validate()
        self.assertEqual(error.exception.status_code, 503)

    def test_invalid_and_expired_tokens_do_not_query_database(self):
        for failure in (InvalidToken(), ExpiredToken()):
            with self.subTest(failure=type(failure).__name__):
                self.jwt.decode.side_effect = failure
                with self.assertRaises(HTTPError) as error:
                    self.validate()
                self.assertEqual(error.exception.status_code, 401)
        self.db.assert_not_called()

    def test_missing_subject_or_deleted_user(self):
        for payload, user in (({}, {'id': 1}), ({'sub': '1'}, None)):
            self.jwt.decode.return_value = payload
            self.cursor.fetchone.return_value = user
            with self.assertRaises(HTTPError) as error:
                self.validate()
            self.assertEqual(error.exception.status_code, 401)


if __name__ == '__main__':
    unittest.main()

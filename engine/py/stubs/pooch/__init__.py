"""Stub: librosa only needs pooch for its example audio files, which Crate Scraper never loads."""


class _Nothing:
    registry: dict = {}

    def load_registry(self, *a, **k):
        pass

    def fetch(self, *a, **k):
        raise RuntimeError("Example files are not available in the browser")


def create(*a, **k):
    return _Nothing()


def os_cache(*a, **k):
    return "/tmp/pooch"

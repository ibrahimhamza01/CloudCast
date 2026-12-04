"""API exceptions that map to structured JSON responses."""


class ApiError(Exception):
    """A request or availability failure with a public message and status."""

    def __init__(
        self,
        message: str,
        status: int = 400,
        code: str = "bad_request",
        details: dict | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code
        self.details = details or {}


class ArtifactUnavailable(ApiError):
    """An optional research artifact is not present in this deployment."""

    def __init__(self, artifact: str) -> None:
        super().__init__(
            f"Research artifact '{artifact}' is not available.",
            status=503,
            code="artifact_unavailable",
            details={"artifact": artifact},
        )


class NotReady(ApiError):
    """Essential dataset or forecast inputs did not load."""

    def __init__(self, message: str = "Forecasting service is not ready.") -> None:
        super().__init__(message, status=503, code="not_ready")

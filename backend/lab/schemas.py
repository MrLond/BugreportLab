from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

Severity = Literal["Blocker", "Critical", "Major", "Minor", "Trivial", "Not specified"]
Priority = Literal["P0", "P1", "P2", "P3", "Not specified"]
Reproducibility = Literal["Always", "Sometimes", "Once", "Unknown"]
LongText = Annotated[str, StringConstraints(max_length=4000)]
Step = Annotated[str, StringConstraints(max_length=1000)]
Feedback = Annotated[str, StringConstraints(min_length=1, max_length=2000)]
FeedbackList = Annotated[list[Feedback], Field(max_length=12)]

RUBRIC = {
    "title": 10,
    "environment": 15,
    "steps": 25,
    "actual": 15,
    "expected": 15,
    "classification": 10,
    "clarity": 10,
}
RUBRIC_VERSION = "1.0"


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Content(StrictModel):
    summary: str = Field("", max_length=180)
    project: str = Field("", max_length=120)
    environment: LongText = ""
    preconditions: LongText = ""
    steps: list[Step] = Field(default_factory=list, max_length=30)
    actual: LongText = ""
    expected: LongText = ""
    severity: Severity = "Not specified"
    priority: Priority = "Not specified"
    reproducibility: Reproducibility = "Unknown"
    additional: LongText = ""

    @field_validator("summary", "project")
    @classmethod
    def one_line(cls, value: str):
        if any(char in value for char in "\r\n"):
            raise ValueError("Expected a single line")
        return value


class ExampleContent(Content):
    @model_validator(mode="after")
    def complete_example(self):
        if self.model_fields_set != set(Content.model_fields):
            raise ValueError("All example fields must be present")
        return self


class SaveReport(StrictModel):
    content: Content
    revision: int = Field(ge=1)


class ReviewCommand(StrictModel):
    consent: Literal[True]
    force: bool = False


class ExampleCommand(StrictModel):
    consent: Literal[True]
    version_id: int = Field(gt=0)


class Preferences(StrictModel):
    theme: Literal["dark", "light"]
    language: Literal["ru", "en"]


class Criterion(StrictModel):
    key: Literal[
        "title",
        "environment",
        "steps",
        "actual",
        "expected",
        "classification",
        "clarity",
    ]
    score: int = Field(ge=0, le=25)
    max_score: int
    explanation: Feedback
    issues: FeedbackList
    recommendations: FeedbackList


class SuggestedSeverity(StrictModel):
    value: Severity | None
    explanation: Feedback


class SuggestedPriority(StrictModel):
    value: Priority | None
    explanation: Feedback


class ReviewResult(StrictModel):
    summary: Feedback
    criteria: list[Criterion] = Field(min_length=7, max_length=7)
    strengths: FeedbackList
    issues: FeedbackList
    recommendations: FeedbackList
    uncertainty: FeedbackList
    suggested_severity: SuggestedSeverity
    suggested_priority: SuggestedPriority

    @model_validator(mode="after")
    def validate_rubric(self):
        if {criterion.key for criterion in self.criteria} != RUBRIC.keys():
            raise ValueError("Each rubric criterion must occur exactly once")
        if any(
            criterion.max_score != RUBRIC[criterion.key]
            or criterion.score > criterion.max_score
            for criterion in self.criteria
        ):
            raise ValueError("Criterion scores must respect the rubric")
        return self

    @property
    def total(self):
        return sum(criterion.score for criterion in self.criteria)

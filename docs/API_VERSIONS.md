# SAP Cloud ALM API versions

Every service calmcp talks to is on API version **`v1`** — that is the version in the URL path and
it has not changed. What moves between refreshes is the *spec revision* of each individual API.


| Artifact | Version | API | Service path |
| --- | --- | --- | --- |
| CALM_TKM | 1.0.31 | Tasks | `/calm-tasks/v1` |
| CALM_PJM | 1.0.12 | Projects | `/calm-projects/v1` |
| CALM_PH | 1.3.0 | Process Hierarchy | `/calm-processhierarchy/v1` |
| CALM_TM | 1.0.6 | Test Cases | `/calm-testmanagement/v1` |
| CALM_CDM_ODATA | 1.0.6 | Features | `/calm-features/v1` |
| CALM_SD | 1.0.4 | Documents | `/calm-documents/v1` |
| CALM_LMS | 1.0.0 *(content changed 2026-09-21)* | Landscape | `/calm-landscape/v1` |
| CALM_BSM | 1.0.0 | Status Events | `/bsm-service/v1` |
| CALM_ANALYTICS_ODATA | 1.1.0 | Analytics | `/calm-analytics/v1/odata/v4/analytics` |
| CALM_PM | 1.1.0 | Process Scopes | `/calm-processmanagement/v1` |
| CALM_PMGE | 1.0.0 | Custom Processes | `/calm-processauthoring/v1` |
| CALM_TM_PLAN | 1.0.2 | Test Plans *(BETA)* | `/calm-testmanagement-testplans/v1` |
| CALM_XLIB_APP | 1.0.5 | Cross-Library Applications | `/calm-crosslibraryapplications/v1` |
| CALM_XLIB_DEV | 1.0.5 | Cross-Library Developments | `/calm-crosslibrarydevelopments/v1` |
| CALM_XLIB_CON | 1.0.3 | Cross-Library Configurations | `/calm-crosslibraryconfigurations/v1` |
| CALM_XLIB_INT | 1.0.5 | Cross-Library Interfaces | `/calm-crosslibraryinterfaces/v1` |

Specs last compared with the SAP Business Accelerator Hub on **2026-12-21**; every spec in the
package carries the hub date **2026-11-30**. Byte for byte, only the four cross-library specs
changed since the 2026-10-28 pull:

- **Applications 1.0.5**: application types `APP_AI_AGENT` and `APP_WEB_CLIENT_UI`.
- **Configurations 1.0.3**: configuration type `CFG_WORKFLOW`, activity types
  `CONF_ACT_FIORI_APPLICATION` and `CONF_ACT_CBC_SSCUI`; priority and readiness are listed on
  configurations and no longer on configuration activities.
- **Developments 1.0.5**: 26 more development types; `DEV_FUNCTION_MODULE` left the enum ("replaced
  by FUNCTION_GROUP"); the default type is `DEV_BTP_APP_EXTENSION` instead of
  `DEV_CUSTOM_FIORI_APPLICATION`.
- **Interfaces 1.0.5**: `ODATA_V2` and `ODATA_V4` left the enum ("replaced by ODATA"); new fields
  `interfaceUsageFrequencyCode`, `interfaceUsageScheduleCode`, `interfaceDataFlowDirectionCode`,
  `interfaceExecutionModeCode`, each with a code list (`InterfaceUsageFrequencies`, ...) and a
  navigation (`toInterfaceUsageFrequency`, ...). calmcp does not list these four code lists: the
  codes are plain words, and the `calm_list` resource enum is at its size budget.

Checked on a tenant (2026-12-21): every new value is stored as sent; a development created without
a type gets `DEV_BTP_APP_EXTENSION`; `DEV_FUNCTION_MODULE` is stored as `DEV_FUNCTION_GROUP` and
`ODATA_V4` as `ODATA`. calmcp still accepts the three deprecated values.

Previous pull (2026-10-28, hub date 2026-10-08), changes since 2026-09-21:

- **Process Hierarchy 1.3.0**: hierarchy nodes have an `ownerId` (selectable, sortable).
- **Analytics 1.1.0**: a new provider `ConfigurationChecks`; tags renamed without spaces
  (`StatusEvents`, `QualityGates`, ...). calmcp does not offer `ConfigurationChecks` yet.
- `us20` added to the region list of Status Events, Features, Process Scopes, Custom Processes and
  Analytics, which the previous pull still lacked.

The package also holds APIs calmcp does not call; their specs are kept in `YAML/` for reference:
`CALM_ANALYTICS` (REST analytics), `CALM_ITSM`, `CALM_SR` (service requests), `CALM_LOGS`,
`CALM_METRICS`, `CALM_TRACES`, `CALM_RESOURCE_CHANGES`, `CALM_EVENT_SITUATIONS`, `CALM_IAM` and
`CALM_TEST_AUTOMATION`.

The 2026-09-21 refresh added the `us20` region to most services, SCIM access control lists to
Landscape (same `1.0.0` version string, different content, so compare bytes rather than version
numbers), and priority, readiness, usage, clean core level and upgrade impact classification codes
to the four cross-library services.

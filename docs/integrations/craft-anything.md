# Craft Anything 로컬 MCP 연동

## 목적과 범위

[Craft Anything](https://github.com/storytold/craft-anything)은 Rust 기반 데스크톱 앱·CLI·MCP 서버로, 웹사이트·앱·게임을 관찰하고 근거를 기록한 뒤 별도 프로젝트를 만들고 결과를 비교하는 개발 도구입니다.

AUTO-ONE에서는 **로컬 개발 에이전트의 선택형 조사 도구**로 연결합니다.

- Vercel의 LUCKY 645 웹 앱이나 운영 API에 Craft Anything 바이너리를 포함하지 않습니다.
- 사용자 PC의 Claude Code가 `.mcp.json`을 읽어 로컬 `craft-anything-cli` 프로세스를 실행합니다.
- Craft Anything의 조사 프로젝트와 증거는 `.craft-anything/auto-one.cany/` 아래에 저장되며 Git에는 올리지 않습니다.
- AUTO-ONE 코드 수정·커밋·배포는 기존 GitHub PR 및 CI 절차를 그대로 사용합니다. Craft Anything의 조사 결과가 자동으로 운영 브랜치에 반영되지는 않습니다.

Upstream 기준 확인일: 2026-11-28. GitHub 최신 릴리스 확인값은 **v0.6.1**이며 upstream README는 제품 상태를 early alpha로 표시합니다. 라이선스 표기는 MIT OR Apache-2.0입니다. 이 연동은 소스 코드나 자산을 복사하거나 Cargo/npm 의존성으로 추가하지 않고, 공개 MCP 인터페이스만 사용합니다.

- [Upstream repository](https://github.com/storytold/craft-anything)
- [v0.6.1 release](https://github.com/storytold/craft-anything/releases/tag/v0.6.1)
- [Upstream CLI entry point](https://github.com/storytold/craft-anything/blob/main/apps/craft-anything-cli/src/main.rs)
- [Upstream MCP server](https://github.com/storytold/craft-anything/blob/main/crates/mcp/src/lib.rs)
- [Upstream Clean-room rules](https://github.com/storytold/craft-anything/blob/main/AGENTS.md)

## Windows 설치 및 연결

1. 공식 [Releases](https://github.com/storytold/craft-anything/releases/latest)에서 PC에 맞는 Windows x64 MSI를 받습니다. 현재 확인된 최신 릴리스 파일은 `craft-anything-0.6.1-windows-x64.msi`입니다.
2. 릴리스의 `SHA256SUMS.txt`에서 내려받은 파일의 체크섬을 확인한 다음 설치합니다.
3. PowerShell을 새로 열고 아래 명령을 실행합니다.

```powershell
Get-Command craft-anything-cli
craft-anything-cli --version
craft-anything-cli doctor
```

4. AUTO-ONE 저장소 루트에서 Claude Code를 실행합니다. 저장소의 `.mcp.json`이 Craft Anything MCP 서버를 등록합니다.
5. Claude Code에서 `/mcp`를 열어 `craft-anything` 서버가 연결됐는지 확인합니다. 첫 실행 때 서버를 시작할 수 없다면 PowerShell에서 `craft-anything-cli doctor` 결과와 PATH를 확인합니다.

다른 MCP 클라이언트는 해당 클라이언트 설정에 아래 명령과 인수를 같은 순서로 등록할 수 있습니다.

```powershell
craft-anything-cli --clean-room --project .craft-anything/auto-one.cany mcp --restricted --allow-web --allow-capture
```

## 기본 안전 설정

`.mcp.json`은 다음 제한을 의도적으로 유지합니다.

| 설정 | 적용 | 이유 |
|---|---|---|
| `--clean-room` | 켬 | 웹 방문자에게 보이는 화면·텍스트·레이아웃을 관찰하고, 대상의 내부 소스/파일을 읽는 Deep 도구는 기본 차단 |
| `--restricted` | 켬 | 로컬 PC를 변경하는 일부 도구를 숨기고 공유 호스트용 제한 적용 |
| `--allow-web` | 켬 | 공개 웹페이지 열기 허용 |
| `--allow-capture` | 켬 | 공개 웹페이지 스크린샷·상태 캡처 허용 |
| `--allow-run` | **끄기** | 코드 실행이나 장치 변경 도구는 MCP의 동의 절차를 유지 |
| `--deep` | **끄기** | 파일 접근 범위를 전용 읽기/쓰기 루트로 제한하는 upstream 옵션이 현재 CLI entry point에서 확인되지 않아 Deep 파일 조사를 기본 연결에 넣지 않음 |

중요: upstream 문서는 Clean room이 운영체제 샌드박스가 아니라고 명시합니다. 따라서 이 연결을 PC 전체 파일 격리나 무제한 실행 권한으로 간주하면 안 됩니다. 또한 로그인된 웹사이트에 대한 sign-in/sign-out이나 비공개 계정 접근은 연결 범위에 포함하지 않습니다.

AUTO-ONE의 로컬 소스 코드 검토는 현재 연결에서 자동으로 허용되지 않습니다. 이 작업은 GitHub 연결을 통해 수행합니다. 추후 upstream에서 명시적인 읽기/쓰기 루트 제한이 제공되고 실제 검증되면, 사용자 소유 파일에 대한 Deep 모드를 별도 검토할 수 있습니다. 타사 소프트웨어의 소스·설치 파일을 읽거나 복제하는 용도로 사용하지 않습니다.

## AUTO-ONE에서 활용할 작업

- **UI 비교:** 공개 Preview URL을 열고 넓은 화면·태블릿·모바일 폭에서 화면 상태를 캡처합니다.
- **동작 점검:** 메뉴 열기, 탭 이동, 검색·필터 등 공개 화면에서 수행 가능한 흐름을 조사하고 관찰 사실과 추정을 구분해 기록합니다.
- **근거 관리:** 발견 사항과 미확인 항목을 Craft Anything 프로젝트 증거로 남기고, AUTO-ONE 수정은 별도 PR로 작성합니다.
- **품질 확인:** 변경 전·후의 공개 화면을 비교하고, 누락된 시각 요소나 반응형 문제를 다음 개발 작업으로 변환합니다.

권장 대상은 로그인 없이 볼 수 있는 AUTO-ONE/LUCKY 645 Preview 또는 사용자가 조사 권한을 가진 웹사이트입니다. 다른 서비스의 로고·이미지·문구를 복사하지 않고, 관찰한 동작과 레이아웃 요구사항만 자체 구현 명세로 정리합니다.

## 상태 및 제한

- 저장소에 연결 설정과 문서는 추가하지만, 현재 실행 환경에는 사용자의 Windows PC에 설치된 `craft-anything-cli`가 없으므로 실제 로컬 MCP 핸드셰이크는 아직 검증하지 못했습니다.
- GitHub Actions는 설정 JSON과 안전 플래그를 검사합니다. CLI 설치 여부나 사용자의 Claude Code 연결 상태를 대신 확인하지는 않습니다.
- Craft Anything은 early alpha입니다. 기능·에이전트 호환성·플랫폼별 동작은 릴리스마다 달라질 수 있습니다.
- MCP 서버를 연결해도 ChatGPT 웹 세션이나 Vercel 서버가 사용자의 PC에서 로컬 프로세스를 실행할 수 있게 되는 것은 아닙니다. 이 설정은 로컬 MCP 클라이언트를 위한 연결입니다.

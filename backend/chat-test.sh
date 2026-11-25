#!/usr/bin/env bash

set -uo pipefail

base_url="${1:-http://localhost:4000}"
base_url="${base_url%/}"
if [[ "$base_url" != */api/v1 ]]; then
  base_url="$base_url/api/v1"
fi

timeout_seconds="${MOVIECHAT_E2E_TIMEOUT_SECONDS:-180}"

if ! command -v curl >/dev/null 2>&1; then
  echo 'ERROR: curl is required.' >&2
  exit 2
fi
work_dir="$(mktemp -d)"
trap 'rm -rf -- "$work_dir"' EXIT

passed=0
failed=0
manual=0
conversation_id=''
last_response=''

json_escape() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//$'\n'/\\n}"
  value="${value//$'\r'/\\r}"
  value="${value//$'\t'/\\t}"
  printf '%s' "$value"
}

start_test() {
  local number="$1"
  local name="$2"
  local response_file="$work_dir/create-$number.json"

  printf '\n============================================================\n'
  printf 'TEST %s: %s\n' "$number" "$name"
  printf '============================================================\n'

  if ! curl --silent --show-error --fail-with-body \
    --max-time "$timeout_seconds" \
    --request POST "$base_url/conversations" \
    --header 'X-MovieChat-Local-E2E: true' \
    --header 'Content-Type: application/json' \
    --data "{\"title\":\"E2E $(json_escape "$number: $name")\"}" \
    --output "$response_file"; then
    printf 'ERROR: conversation creation failed:\n' >&2
    cat "$response_file" >&2 2>/dev/null || true
    conversation_id=''
    return 1
  fi

  conversation_id="$(sed -nE 's/.*"id":"([0-9a-fA-F-]{36})".*/\1/p' "$response_file" | head -n 1)"
  if [[ -z "$conversation_id" ]]; then
    printf 'ERROR: no conversation UUID in response:\n' >&2
    cat "$response_file" >&2
    return 1
  fi
}

send_turn() {
  local prompt="$1"
  local response_file="$work_dir/response-${conversation_id}-$(date +%s%N).sse"

  printf '\nUSER:\n%s\n\n' "$prompt"
  curl --silent --show-error --fail-with-body --no-buffer \
    --max-time "$timeout_seconds" \
    --request POST "$base_url/chat/$conversation_id/stream" \
    --header 'X-MovieChat-Local-E2E: true' \
    --header 'Accept: text/event-stream' \
    --header 'Content-Type: application/json' \
    --data "{\"message\":\"$(json_escape "$prompt")\"}" \
    2>&1 | tee "$response_file"
  local curl_status="${PIPESTATUS[0]}"
  last_response="$response_file"
  printf '\n'

  return "$curl_status"
}

contains() {
  grep --quiet --fixed-strings -- "$1" "$last_response"
}

contains_pattern() {
  grep --quiet --extended-regexp -- "$1" "$last_response"
}

result() {
  local status="$1"
  local reason="$2"

  printf '%s: %s\n' "$status" "$reason"
  case "$status" in
    PASS) passed=$((passed + 1)) ;;
    FAIL) failed=$((failed + 1)) ;;
    MANUAL) manual=$((manual + 1)) ;;
  esac
}

if start_test 1 'Basic movie query' && send_turn 'Tell me about The Dark Knight.'; then
  contains '"name":"The Dark Knight"' && result PASS 'structured entity contains The Dark Knight' \
    || result FAIL 'structured SSE did not contain The Dark Knight'
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 2 'Person query' && send_turn 'Tell me about Christopher Nolan.'; then
  contains '"name":"Christopher Nolan"' && result PASS 'structured entity contains Christopher Nolan' \
    || result FAIL 'structured SSE did not contain Christopher Nolan'
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 3 'Character query' && send_turn 'Tell me about Wolverine.'; then
  contains '"name":"Wolverine"' && result PASS 'structured entity contains Wolverine' \
    || result FAIL 'structured SSE did not contain Wolverine'
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 4 'Current-turn movie reference' \
  && send_turn 'Tell me about The Dark Knight.' \
  && send_turn 'Who directed it?'; then
  contains '"name":"The Dark Knight"' && result PASS 'follow-up resolved to The Dark Knight' \
    || result FAIL 'follow-up did not expose The Dark Knight in structured SSE'
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 5 'Current-turn character reference' \
  && send_turn 'Tell me about Wolverine.' \
  && send_turn 'What is his origin?'; then
  contains '"name":"Wolverine"' && result PASS 'follow-up resolved to Wolverine' \
    || result FAIL 'follow-up did not expose Wolverine in structured SSE'
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 6 'Comparison reference' \
  && send_turn 'Compare Inception and Interstellar.' \
  && send_turn 'Which one was released first?'; then
  if contains '"name":"Inception"' && contains '"name":"Interstellar"'; then
    result PASS 'comparison follow-up preserved both movies'
  else
    result FAIL 'comparison follow-up did not preserve both movies'
  fi
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 7 'Explicit comparison reference' \
  && send_turn 'Compare Inception and Interstellar.' \
  && send_turn 'Tell me about the first one.'; then
  contains '"name":"Inception"' && result PASS 'first one resolved to Inception' \
    || result FAIL 'first one did not resolve to Inception'
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 8 'Recommendation safety' \
  && send_turn 'Recommend some Christopher Nolan movies.' \
  && send_turn 'Which movie should I watch?'; then
  contains_pattern 'Do you mean|Which movie (are you referring to|do you mean)' \
    && result PASS 'system requested clarification' \
    || result FAIL 'system selected or answered without a deterministic clarification'
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 9 'Current context beats stale context' \
  && send_turn 'Tell me about Christopher Nolan.' \
  && send_turn 'Tell me about Wolverine.' \
  && send_turn 'What did he do?'; then
  if contains '"name":"Wolverine"' && ! contains '"name":"Christopher Nolan"'; then
    result PASS 'reference resolved to Wolverine and not Christopher Nolan'
  else
    result FAIL 'reference did not resolve exclusively to Wolverine'
  fi
else result FAIL 'HTTP/SSE request failed'; fi

if start_test 10 'Stale context safety' \
  && send_turn 'Tell me about Christopher Nolan.' \
  && send_turn 'Tell me about Arrival.' \
  && send_turn 'Tell me about Inception.' \
  && send_turn 'Tell me about Interstellar.' \
  && send_turn 'Tell me about The Dark Knight.' \
  && send_turn 'Tell me about Memento.' \
  && send_turn 'Tell me about Dunkirk.' \
  && send_turn 'What did he do?'; then
  contains_pattern 'Which person (are you referring to|do you mean)|Which person or movie are you referring to|Do you mean' \
    && result PASS 'stale person context was not resurrected' \
    || result FAIL 'system did not request clarification for stale person context'
else result FAIL 'HTTP/SSE request failed'; fi

printf '\n============================================================\n'
printf 'RESULTS: %d PASS / %d FAIL / %d MANUAL\n' "$passed" "$failed" "$manual"
printf '============================================================\n'

((failed == 0))

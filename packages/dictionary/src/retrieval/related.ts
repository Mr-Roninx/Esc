import { stem } from './words'

/** Words people use for the same thing in software. Each line is one meaning. */
const SAME_MEANING = `
login signin signon auth authentication credential password session
signup register registration
permission authorization role access privilege
encrypt cipher crypto hash scramble
secret token key credential confidential private
payment billing checkout charge invoice money pay card
price pricing plan tier subscription cost
quota limit allowance usage
throttle rate limit flood
error exception failure fault crash bug
retry again attempt backoff
delete remove erase uninstall drop purge
create add new insert generate
undo rollback revert restore recover
backup snapshot copy restore
store save persist write
database db storage persistence sql
table model entity schema
migration migrate upgrade
newer latest upgrade outdated version release
cache remember reuse
download fetch retrieve transfer pull
upload send push publish
request http call api endpoint route
webhook event notification callback hook
duplicate twice repeat idempotent
lock mutex exclusive concurrency concurrent parallel simultaneous race
conflict clash collision overlap
agent bot assistant ai llm
thread worker job queue process
schedule cron timer interval
watch observe monitor listen notice detect
folder directory path
file document
config configuration settings preferences options
environment env variable
dependency package library module third manifest
import require include
install setup
check validate verify confirm inspect
test spec check coverage
health doctor diagnose status
search find lookup query locate
filter select choose pick
sort order rank
parse read scan crawl extract
compress zip archive unzip unpack extract
temporary temp tmp
checksum digest hash integrity tamper
compare diff difference change delta
impact affected consequence effect dependent
history log timeline audit record
log logging logger print output
terminal console shell cli command
completion autocomplete suggest suggestion
typo misspell fuzzy closest
color style theme pretty format
spinner progress loading wait
screen page view interface ui
button click component widget
form input field
chart graph diagram flowchart plot
deploy deployment release ship pipeline ci
container docker image
server host backend service
customer user account client member
ticket task issue todo
finish finished complete done close
incident outage postmortem downtime
rule policy constraint forbid forbidden
boundary layer architecture
sandbox isolated isolation virtual
exit quit stop terminate
repository repo git vcs commit
translate language locale i18n
date time clock timestamp
phone mobile device handset tablet
computer machine host workstation
emulator simulator virtual
analytics telemetry statistics stats metrics usage tracking
process subprocess spawn program executable run
image picture photo screenshot
size large big bytes length
feature flag toggle experimental option
plugin extension addon
clean delete clear
template scaffold boilerplate
device connected attached plugged discovery
editor ide
website site web browser
network connection socket
certificate sign signing codesign
readable human pretty format
persistent persist state preference
email mail message
`

const meanings = new Map<string, Set<string>>()
for (const line of SAME_MEANING.trim().split('\n')) {
  const words = line.split(' ').map(stem)
  for (const word of words) {
    const others = meanings.get(word) ?? new Set<string>()
    for (const other of words) if (other !== word) others.add(other)
    meanings.set(word, others)
  }
}

/** Other words for the ones asked for. */
export function relatedWords(words: string[]): string[] {
  return [...new Set(words.flatMap((word) => [...(meanings.get(word) ?? [])]))].filter((word) => !words.includes(word))
}

// The same fixed vocabulary at both ends. Never put arguments, model prose,
// filenames, web addresses, action summaries or credentials on the line.
const activities = {
  computer_run: 'Running code',
  file_read: 'Reading a file',
  file_write: 'Writing a file',
  file_list: 'Looking through files',
  file_search: 'Searching files',
  file_send: 'Sharing a file',
  transcribe: 'Listening to a recording',
  knowledge_search: 'Reading the library',
  list_memories: 'Reading saved notes',
  chat_search: 'Searching chats',
  chat_read: 'Reading a chat',
  update_owner: 'Writing an update',
  team_list: 'Checking the team',
  team_status: 'Checking the team',
  team_routines: 'Checking team routines',
  routine_switch: 'Updating a routine',
  routine_save: 'Saving a routine',
  bot_create: 'Creating a bot',
  bot_update: 'Updating a bot',
  bot_delete: 'Removing a bot',
  ask_teammate: 'Asking a teammate',
  tasks_list: 'Checking tasks',
  task_create: 'Adding a task',
  task_update: 'Updating a task',
  apps_list: 'Checking connected apps',
  app_read: 'Reading an app',
  app_actions: 'Checking app actions',
  app_act: 'Using an app',
  postiz_overview: 'Checking Postiz',
  postiz_post: 'Working in Postiz',
  gmail_draft: 'Saving a Gmail draft',
  routines_list: 'Checking routines',
  routine_create: 'Creating a routine',
  routine_pause: 'Updating a routine',
  web_read: 'Reading a web page',
  request_approval: 'Requesting approval',
  browser_open: 'Opening a page',
  browser_look: 'Reading the page',
  browser_click: 'Clicking a button',
  browser_type: 'Filling a field',
  browser_press: 'Pressing a key',
  browser_choose: 'Choosing an option',
  browser_upload: 'Uploading a file',
  browser_download: 'Downloading a file',
  browser_screenshot: 'Capturing the page',
  instagram_stats: 'Checking Instagram',
  instagram_research: 'Researching on Instagram',
  instagram_transcript: 'Transcribing a video',
  site_deploy: 'Publishing a site',
  mac_request: 'Requesting Mac access',
  mac_files: 'Checking Mac files',
  mac_apply: 'Updating Mac files',
  search_library: 'Reading the library',
  search_chats: 'Searching chats',
  read_chat: 'Reading a chat',
  run_code: 'Running code',
  read_file: 'Reading a file',
  make_file: 'Making a file',
  edit_file: 'Editing a file',
  make_image: 'Creating an image',
  look_at_image: 'Reviewing an image',
  watch_video: 'Reviewing a recording',
  browser_move: 'Navigating the page',
  browser_picture: 'Capturing the page',
  browser_submit: 'Submitting a form',
  browser_sign_in: 'Signing in',
  find_app_action: 'Checking app actions',
  read_app: 'Reading an app',
  use_app: 'Using an app',
  find_connection_tools: 'Checking connections',
  use_connection: 'Using a connection',
  plan_research: 'Planning the research',
  open_sources: 'Reading sources',
  read_page: 'Reading a web page',
  save_fact: 'Saving a fact',
  research_notes: 'Reviewing notes',
  write_report: 'Writing the report',
  read_private_page: 'Reading a page',
  save_page: 'Saving a page',
  remember: 'Saving a note',
  remember_from_source: 'Saving a note',
  forget: 'Removing a note',
  undo_memory: 'Restoring notes',
  list_batches: 'Checking saved lists',
  run_batch: 'Processing the list',
  find_skills: 'Checking skills',
  read_skill: 'Reading a skill',
  save_skill: 'Saving a skill',
  list_routines: 'Checking routines',
  list_watches: 'Checking watches',
  add_reminder: 'Setting a reminder',
  add_routine: 'Creating a routine',
  change_routine: 'Updating a routine',
  remove_routine: 'Removing a routine',
  manage_watch: 'Updating a watch',
  watch_page: 'Watching a page',
  watch_app: 'Watching an app',
  youtube_search: 'Searching YouTube',
  youtube_channel: 'Checking a channel',
  youtube_comments: 'Reading comments',
  youtube_watch: 'Reviewing a video',
  youtube_info: 'Checking video details',
  x_post: 'Reading a post',
  tiktok_post: 'Reading a post',
}
const phrases = new Set([
  ...Object.values(activities), 'Working on the project', 'Copying your files',
  'Reading a web page', 'Searching the web', 'Listening to your recording',
  'Checking the handoff', 'Checking the result', 'Putting it together',
  'Planning the next step', 'Applying your update', 'Thinking it through', 'Typing',
  'Building the doc', 'Writing the script', 'Making the sheet', 'Building the slides',
  'Editing the video', 'Running the tests', 'Checking the sub-agent',
  'Checked the library', 'Checked the files', 'Ran the tests',
])

// Only the operation and destination type are relevant. Never inspect file
// contents, notes, the search query or words mentioned in an arbitrary script.
function specific(tool, input) {
  if (tool === 'make_file' || tool === 'file_write') {
    const path = tool === 'make_file' ? input?.name : input?.path
    if (typeof path !== 'string') return
    if (/\.(?:docx?|pdf|md|rtf|odt)$/i.test(path)) return 'Building the doc'
    if (/\.(?:xlsx?|csv|ods|tsv)$/i.test(path)) return 'Making the sheet'
    if (/\.pptx?$/i.test(path)) return 'Building the slides'
    if (/\.(?:[cm]?[jt]s|py|rb|sh|bash|zsh|ps1)$/i.test(path)) return 'Writing the script'
  }
  if (tool === 'edit_file' && typeof input?.cell === 'string') return 'Making the sheet'
  if (tool === 'app_act' || (tool === 'use_app' && !input?.chooseAccount)) {
    const action = tool === 'app_act' ? input?.action : input?.slug
    if (action === 'GOOGLEDOCS_CREATE_DOCUMENT') return 'Building the doc'
    if (action === 'GOOGLESHEETS_CREATE_SPREADSHEET') return 'Making the sheet'
  }
  if (tool !== 'computer_run' || typeof input?.command !== 'string' || input.cwd === '/vault-job') return
  const cmd = input.command.trim()
  // A direct invocation only, never a quoted example, a pipe, or a later
  // command in a sequence which may not have started.
  if (cmd.length > 20000 || /[\r\n;&|`$<>]/.test(cmd)) return
  if (/^(?:node --test|(?:npm|yarn|pnpm|bun) (?:run )?test|(?:npx )?(?:vitest|jest|playwright test)|(?:python3? -m )?pytest|python3? -m unittest|go test|cargo test)(?:\s|$)/.test(cmd))
    return 'Running the tests'
  if (/^rgos-video edit\s/.test(cmd) || (/^ffmpeg\s/.test(cmd) && /\s-i\s/.test(cmd) && /\.(?:mp4|mov|webm|mkv|m4v)['"]?$/i.test(cmd)))
    return 'Editing the video'
}

export function afterTool(tool, caption, ok) {
  if (tool === 'update_owner') return 'Planning the next step'
  if (ok) {
    if (tool === 'ask_teammate') return 'Checking the sub-agent'
    if (tool === 'knowledge_search' || tool === 'search_library') return 'Checked the library'
    if (tool === 'file_search' || tool === 'file_list') return 'Checked the files'
    if (caption === 'Running the tests') return 'Ran the tests'
  }
  return 'Thinking it through'
}

export function toolCaption(tool, project = false, input) {
  const label = specific(tool, input)
  if (label) return label
  if (tool === 'computer_run' && project) return 'Working on the project'
  return Object.hasOwn(activities, tool) ? activities[tool] : 'Handling it'
}

export function safeCaption(note) {
  // These labels also appear in snapshots from the preceding server.
  if (note === 'Running a command') return 'Running code'
  if (note === 'Searching team knowledge') return 'Reading the library'
  return phrases.has(note) ? note : undefined
}

// Tools can overlap. Finishing one must not hide another still in flight.
export function watchTools(call, progress) {
  const active = new Map()
  const show = (caption) => {
    // Like bridge notifications, a listener cannot prevent work or change its result.
    try {
      Promise.resolve(progress(caption)).catch(() => {})
    } catch {}
  }
  return async (ctx, name, args) => {
    const id = Symbol()
    const cwd = args?.cwd
    const project = (cwd === undefined && !!ctx.productRole) || cwd === '/workspace/rhare' ||
      (typeof cwd === 'string' && cwd.startsWith('/product/'))
    const caption = toolCaption(name, project, args)
    active.set(id, caption)
    show(caption)
    let result
    try {
      result = await call(ctx, name, args)
      return result
    } finally {
      active.delete(id)
      show([...active.values()].at(-1) ?? afterTool(name, caption, result?.ok))
    }
  }
}

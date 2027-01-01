import {
  AtSign,
  Blocks,
  CalendarDays,
  Camera,
  CircleDashed,
  Clapperboard,
  Columns3,
  AudioLines,
  FileText,
  FolderOpen,
  GitBranch,
  ListChecks,
  type LucideIcon,
  Mail,
  MessageSquare,
  Palette,
  Pin,
  Presentation,
  Play,
  Sheet,
  Video,
} from 'lucide-react'
import { LogoTile } from './brand/app-icons'
import './app-icons.css'

// These drawings stand in until this server has the app's own logo. The page
// never loads a picture from anywhere else.
const icons: [RegExp, LucideIcon, string][] = [
  [/^googlemeet$/, Video, 'green'],
  [/^zoom$/, Video, 'blue'],
  [/^fathom$/, AudioLines, 'indigo'],
  [/^youtube$/, Play, 'red'],
  [/^instagram$/, Camera, 'coral'],
  [/^tiktok$/, Clapperboard, 'gray'],
  [/^canva$/, Palette, 'blue'],
  [/^pinterest$/, Pin, 'red'],
  [/^threads$/, AtSign, 'gray'],
  [/^linear$/, CircleDashed, 'indigo'],
  [/^asana$/, ListChecks, 'coral'],
  [/^trello$/, Columns3, 'blue'],
  [/calendar/, CalendarDays, 'blue'],
  [/mail|outlook/, Mail, 'red'],
  [/sheet|excel/, Sheet, 'green'],
  [/slide|powerpoint/, Presentation, 'amber'],
  [/docs|notion/, FileText, 'blue'],
  [/drive|dropbox/, FolderOpen, 'amber'],
  [/slack|teams|discord/, MessageSquare, 'green'],
  [/git/, GitBranch, 'gray'],
]
declare const __BRANDED__: boolean
export function AppTile({ slug }: { slug: string }) {
  const [, Icon = Blocks, color = 'purple'] = icons.find(([match]) => match.test(slug)) || []
  if (__BRANDED__ && /^[a-z0-9_-]+$/.test(slug)) return <LogoTile key={slug} slug={slug} color={color} Icon={Icon} />
  return (
    <span aria-hidden="true" className={'ca-app-icon ' + color}>
      <Icon size={22} />
    </span>
  )
}

const googleFile = { label: 'Google file link or ID', placeholder: 'Paste link or ID', required: true }
export const sources: {
  slug: string
  name: string
  scope: string
  button: string
  creator?: string
  meeting?: { read: string; note: string }
  input?: { label: string; placeholder: string; required?: boolean }
}[] = [
  {
    slug: 'gmail',
    name: 'Gmail',
    scope: 'Up to 5 subjects, senders and snippets',
    button: 'Read mail',
    input: { label: 'Gmail search (optional)', placeholder: 'in:inbox' },
  },
  {
    slug: 'youtube',
    name: 'YouTube',
    scope: 'Your channel summary and up to 10 recent public uploads',
    button: 'Read channel and uploads',
    creator:
      'Compare titles, dates and available counts in the channel overview. Choose a video to review its description. No video or audio is downloaded.',
  },
  {
    slug: 'instagram',
    name: 'Instagram',
    scope: 'Captions and available counts from up to 10 of your posts',
    button: 'Read captions',
    creator:
      'Requires a Business or Creator account with Instagram Login. Photos, videos and comments stay out of the preview.',
  },
  {
    slug: 'tiktok',
    name: 'TikTok',
    scope: 'Your 10 latest public video titles, descriptions and counts',
    button: 'Read public videos',
    creator:
      'Requires permission to list videos. Includes available views, likes, comments and shares as counts only.',
  },
  {
    slug: 'canva',
    name: 'Canva',
    scope: 'Your 10 most recently edited designs by title',
    button: 'Read design list',
    creator:
      'Checks your connected team and owner. Includes available page counts and edit dates. No design contents or sharing links.',
  },
  {
    slug: 'pinterest',
    name: 'Pinterest',
    scope: 'Titles and descriptions from up to 10 Pins you own',
    button: 'Read Pins',
    creator:
      'The connected account may include private boards. Check each excerpt before sharing. Private notes, images and board names are excluded.',
  },
  {
    slug: 'threads',
    name: 'Threads',
    scope: 'Text from up to 10 of your own Threads posts',
    button: 'Read posts',
    creator:
      'Requires a Threads OAuth setup in your Composio project. Replies, reposts and attached media are excluded.',
  },
  {
    slug: 'slack',
    name: 'Slack',
    scope: 'One top-level message, without replies',
    button: 'Read message',
    input: { label: 'Slack message link', placeholder: 'Paste a link from Copy link', required: true },
  },
  {
    slug: 'googlemeet',
    name: 'Google Meet',
    scope: 'Transcript excerpts from one past meeting',
    button: 'Find meetings',
    input: { label: 'Google Meet code or direct link', placeholder: 'abc-defg-hij', required: true },
    meeting: {
      read: 'Read transcript',
      note: 'Choose a date within the last 30 days. Up to 100 entries from each of the first 3 transcript segments. Requires transcript access.',
    },
  },
  {
    slug: 'zoom',
    name: 'Zoom',
    scope: 'An existing AI Companion meeting summary',
    button: 'Find meetings',
    input: { label: 'Zoom meeting ID · numbers only', placeholder: '123 456 7890', required: true },
    meeting: {
      read: 'Read summary',
      note: 'Enter the meeting ID without a link or passcode. Requires access to past meetings and summaries on an eligible paid Zoom account.',
    },
  },
  {
    slug: 'fathom',
    name: 'Fathom',
    scope: 'A summary from one recording you can access',
    button: 'Find meetings',
    meeting: {
      read: 'Read summary',
      note: 'Check up to 10 recording titles and dates, including shared meetings available to your account. Select one to read its summary.',
    },
  },
  {
    slug: 'notion',
    name: 'Notion',
    scope: 'Text from the first 50 top-level blocks',
    button: 'Read page',
    input: { label: 'Notion page link or ID', placeholder: 'Paste a full page link or ID', required: true },
  },
  {
    slug: 'github',
    name: 'GitHub',
    scope: 'One issue or pull request, without comments',
    button: 'Read summary',
    input: { label: 'Issue or pull request', placeholder: 'GitHub link or owner/repo#123', required: true },
  },
  {
    slug: 'linear',
    name: 'Linear',
    scope: 'One issue with status, due date and description',
    button: 'Read issue',
    input: { label: 'Linear issue link', placeholder: 'https://linear.app/…/issue/ENG-123', required: true },
  },
  {
    slug: 'asana',
    name: 'Asana',
    scope: 'One task with status, due date and notes',
    button: 'Read task',
    input: { label: 'Asana task link', placeholder: 'https://app.asana.com/…/task/…', required: true },
  },
  {
    slug: 'trello',
    name: 'Trello',
    scope: 'One card with status, due date and description',
    button: 'Read card',
    input: { label: 'Trello card link', placeholder: 'https://trello.com/c/…', required: true },
  },
  {
    slug: 'googledrive',
    name: 'Google Drive',
    scope: 'Up to 10 file names and links',
    button: 'Find files',
    input: { label: 'File name (optional)', placeholder: 'Recently modified files' },
  },
  {
    slug: 'googlecalendar',
    name: 'Google Calendar',
    scope: 'Next 10 events on your primary calendar',
    button: 'Read events',
  },
  {
    slug: 'googledocs',
    name: 'Google Docs',
    scope: 'Text excerpt from the first tab',
    button: 'Read document',
    input: googleFile,
  },
  {
    slug: 'googlesheets',
    name: 'Google Sheets',
    scope: 'Cell values from A1:Z50 on the first sheet',
    button: 'Read cells',
    input: googleFile,
  },
  {
    slug: 'googleslides',
    name: 'Google Slides',
    scope: 'Text excerpt from a presentation',
    button: 'Read slides',
    input: googleFile,
  },
]

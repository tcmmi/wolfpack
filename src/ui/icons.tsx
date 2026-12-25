// One stroke weight, one grid. 16 by 16, 1.25 px lines, square caps, so they sit with the cells.
const P = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.25, 'aria-hidden': true } as const

export const IconPlus = () => <svg {...P}><path d="M8 3v10M3 8h10" /></svg>
export const IconX = () => <svg {...P} strokeWidth={1.4}><path d="M3.5 3h3l6 10h-3z" /><path d="M12.5 3 8.6 7.4M3.5 13l3.9-4.4" /></svg>
export const IconGlobe = () => <svg {...P}><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8h11M8 2.5c1.6 1.6 2.4 3.4 2.4 5.5S9.6 11.9 8 13.5M8 2.5C6.4 4.1 5.6 5.9 5.6 8s.8 3.9 2.4 5.5" /></svg>
export const IconSearch = () => <svg {...P}><circle cx="7" cy="7" r="4.25" /><path d="M10.2 10.2 13 13" /></svg>
export const IconFolderPlus = () => <svg {...P}><path d="M2.5 4.5h4l1.2 1.3h5.8v6.7h-11z" /><path d="M8 7.6v3.2M6.4 9.2h3.2" /></svg>
export const IconFolder = () => <svg {...P}><path d="M2.5 4.5h4l1.2 1.3h5.8v6.7h-11z" /></svg>
export const IconPanel = () => <svg {...P}><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M10 3v10" /></svg>
export const IconUp = () => <svg {...P} strokeWidth={1.5}><path d="M8 13V3.5M4 7.5l4-4 4 4" /></svg>
export const IconDown = () => <svg {...P} width={10} height={10}><path d="M4 6l4 4 4-4" /></svg>
export const IconAgents = () => <svg {...P}><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></svg>
export const IconSettings = () => <svg {...P}><path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6" /><circle cx="10" cy="5" r="1.5" /><circle cx="6" cy="11" r="1.5" /></svg>
export const IconMore = () => <svg {...P}><circle cx="3.5" cy="8" r=".9" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r=".9" fill="currentColor" stroke="none" /><circle cx="12.5" cy="8" r=".9" fill="currentColor" stroke="none" /></svg>
export const IconImport = () => <svg {...P}><path d="M8 2.5v7M5.2 6.9 8 9.7l2.8-2.8" /><path d="M2.5 9.5v3h11v-3" /></svg>
export const IconInbox = () => <svg {...P}><path d="M2.5 9.5 4 3.5h8l1.5 6v3h-11zM2.5 9.5h3.2l.8 1.5h3l.8-1.5h3.2" /></svg>
export const IconReview = () => <svg {...P}><path d="M7 12.5a5.5 5.5 0 1 1 3.9-1.6L13.5 13.5" /><path d="M5 7.2l1.5 1.5L9.2 6" /></svg>
export const IconPin = () => <svg {...P}><path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5" /></svg>
export const IconFork = () => <svg {...P}><circle cx="4.5" cy="3.5" r="1.25" /><circle cx="11.5" cy="3.5" r="1.25" /><circle cx="8" cy="12.5" r="1.25" /><path d="M4.5 4.75V6c0 1.5 1 2.25 3.5 2.75V11.25M11.5 4.75V6c0 1.5-1 2.25-3.5 2.75" /></svg>
export const IconCopy = () => <svg {...P}><rect x="5.5" y="5.5" width="8" height="8" rx="1.25" /><path d="M10.5 3.5v-1h-8v8h1" /></svg>
// Printer's crop marks around the work: Studio.
export const IconStudio = () => <svg {...P}><path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" /><rect x="6" y="6" width="4" height="4" rx=".75" /></svg>
export const IconSplit = () => <svg {...P}><rect x="2.5" y="3" width="4.75" height="10" rx="1.25" /><rect x="8.75" y="3" width="4.75" height="10" rx="1.25" /></svg>
// A lens centred on one mark: a message looked up in the folder before it is sent.
export const IconOptimize = () => <svg {...P}><circle cx="8" cy="8" r=".6" fill="currentColor" stroke="none" /><path d="M8 2v3M8 11v3M2 8h3M11 8h3" /></svg>
export const IconCheck = () => <svg {...P} strokeWidth={1.5}><path d="M3.5 8.5l3 3 6-7" /></svg>
export const IconClose = () => <svg {...P}><path d="M4 4l8 8M12 4l-8 8" /></svg>
export const IconPlay = () => <svg {...P}><path d="M5 3.5v9l7-4.5z" /></svg>
export const IconFlows = () => <svg {...P}><circle cx="4" cy="4" r="1.5" /><circle cx="12" cy="8" r="1.5" /><circle cx="4" cy="12" r="1.5" /><path d="M5.5 4h2.5c1.5 0 2 1 2.3 2.6M5.5 12h2.5c1.5 0 2-1 2.3-2.6" /></svg>
export const IconPool = () => <svg {...P}><path d="M2.5 13.5h11" /><rect x="3.5" y="8" width="2" height="3.5" /><rect x="7" y="5" width="2" height="6.5" /><rect x="10.5" y="2.5" width="2" height="9" /></svg>
// Three stacked coins, the top one a reused copy of the one below.
export const IconSave = () => <svg {...P}><ellipse cx="8" cy="4.5" rx="5" ry="2" /><path d="M3 4.5v3.5c0 1.1 2.24 2 5 2s5-.9 5-2V4.5M3 8v3.5c0 1.1 2.24 2 5 2s5-.9 5-2V8" /></svg>
export const IconLibrary = () => <svg {...P}><rect x="2.5" y="2.5" width="3" height="11" rx=".75" /><rect x="6.5" y="2.5" width="3" height="11" rx=".75" /><path d="M10.6 3.2l2.6-.7 2 10.5-2.6.7z" transform="translate(-1.6 .3)" /></svg>
export const IconClip = () => <svg {...P}><path d="M12.5 7.5 8 12a3 3 0 0 1-4.25-4.25l5-5a2 2 0 0 1 2.83 2.83L6.8 10.4a1 1 0 0 1-1.4-1.4L9.8 4.6" /></svg>
export const IconDiff = () => <svg {...P}><path d="M5 2.5v7M1.5 6h7M8 13h6.5" /><path d="M11 3v7M8.5 7.5 11 10l2.5-2.5" /></svg>
export const IconRewind = () => <svg {...P}><path d="M3 3v3.5h3.5" /><path d="M3.4 6.3A5 5 0 1 1 3.5 10" /></svg>
export const IconShare = () => <svg {...P}><path d="M8 10V2.5M5 5.5l3-3 3 3M3.5 8.5v5h9v-5" /></svg>
export const IconPhone = () => <svg {...P}><rect x="4.5" y="2" width="7" height="12" rx="1.5" /><path d="M7 11.75h2" /></svg>
export const IconClock = () => <svg {...P}><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.25l2 1.25" /></svg>
export const IconBrowser = () => <svg {...P}><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12" /><circle cx="4" cy="4.5" r=".4" fill="currentColor" /></svg>
export const IconBack = () => <svg {...P}><path d="M9.5 4 5.5 8l4 4" /></svg>
export const IconForward = () => <svg {...P}><path d="M6.5 4l4 4-4 4" /></svg>
export const IconReload = () => <svg {...P}><path d="M12.5 7.5A4.5 4.5 0 1 0 11 11" /><path d="M12.75 3.5v4h-4" /></svg>
export const IconCamera = () => <svg {...P}><rect x="2" y="4.5" width="12" height="8.5" rx="1.5" /><circle cx="8" cy="8.75" r="2.25" /><path d="M5.5 4.5 6.5 3h3l1 1.5" /></svg>
export const IconWorkshop = () => <svg {...P}><path d="M10.2 2.7a2.9 2.9 0 0 0-3.3 3.9L2.8 10.7a1.3 1.3 0 0 0 1.9 1.9l4.1-4.1a2.9 2.9 0 0 0 3.9-3.3l-1.7 1.7-1.6-.4-.4-1.6z" /></svg>
export const IconImage = () => <svg {...P}><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><circle cx="6" cy="6.25" r="1" /><path d="M3 11.5l3.2-2.8 2 1.6 2.3-2.4 2.8 2.6" /></svg>
export const IconFile = () => <svg {...P}><path d="M4 2.5h5l3 3v8H4z" /><path d="M9 2.5v3h3" /></svg>
export const IconTerminal = () => <svg {...P}><path d="M3 4.5 6.5 8 3 11.5M8 11.5h5" /></svg>
export const IconCode = () => <svg {...P}><path d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3" /></svg>
export const IconBranches = () => <svg {...P}><circle cx="4" cy="3.5" r="1.5" /><path d="M4 5v8" /><path d="M4 7.5c0 1.6 1 2 2.6 2h3.9" /><path d="M4 5.8c0 .9.7 1.2 1.6 1.2h4.9" /><circle cx="12" cy="7" r="1.25" /><circle cx="12" cy="9.5" r="1.25" /></svg>
export const IconChevron = () => <svg className="chev" width="10" height="10" viewBox="0 0 16 16" aria-hidden><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
export const IconStop = () => <svg {...P}><rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor" stroke="none" /></svg>
export const IconEdit = () => <svg {...P}><path d="M10.5 3.2l2.3 2.3L6 12.3l-3 .7.7-3z" /><path d="M9.3 4.4l2.3 2.3" /></svg>
export const IconTrash = () => <svg {...P}><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>
// A palette: a theme made with an agent.
export const IconPalette = () => <svg {...P}><path d="M8 2.5a5.5 5.5 0 1 0 0 11c.9 0 1.3-.6 1.1-1.3-.3-1 .2-1.7 1.2-1.7h1.4c1.1 0 1.8-.8 1.8-1.9C13.5 4.9 11.1 2.5 8 2.5z" /><circle cx="5.3" cy="7.3" r=".6" /><circle cx="7.6" cy="5" r=".6" /><circle cx="10.5" cy="6" r=".6" /></svg>

export const IconSidebar = () => <svg {...P}><rect x="1.5" y="2.25" width="13" height="11.5" rx="2" /><path d="M6 2.5v11" /></svg>
export const IconKeyboard = () => <svg {...P}><rect x="1" y="3" width="14" height="10" rx="1.75" /><path d="M3.3 6h1m1.8 0h1m1.8 0h1m1.8 0h1M3.3 8.25h1m1.8 0h1m1.8 0h1m1.8 0h1M5.2 10.5h5.6" /></svg>
export const IconSun = () => <svg {...P}><circle cx="8" cy="8" r="3" /><path d="M8 1v2m0 10v2M1 8h2m10 0h2M3 3l1.5 1.5m7 7L13 13M3 13l1.5-1.5m7-7L13 3" /></svg>
export const IconMoon = () => <svg {...P}><path d="M13.95 9.5A6.2 6.2 0 0 1 6.3 2.1a6.1 6.1 0 1 0 7.65 7.4Z" /></svg>
export const IconFilter = () => <svg {...P} strokeLinecap="round"><path d="M1.5 3.75h13M4 8h8m-5.5 4.25h3" /></svg>
export const IconArrow = () => <svg {...P} strokeLinecap="round" strokeLinejoin="round"><path d="M2 8h11m-4.5-4.5L13 8l-4.5 4.5" /></svg>
export const IconStar = ({ filled = false }: { filled?: boolean }) => <svg {...P} strokeLinejoin="round" fill={filled ? 'currentColor' : 'none'}><path d="m8 1.3 2 4.1 4.6.7-3.3 3.2.8 4.6L8 11.7l-4.1 2.2.8-4.6-3.3-3.2 4.6-.7Z" /></svg>
export const IconGrid = () => <svg {...P}><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>
export const IconList = () => <svg {...P} strokeLinecap="round"><path d="M5.5 3h8m-8 5h8m-8 5h8M2 3h.25M2 8h.25M2 13h.25"/></svg>
export const IconArchive = () => <svg {...P}><rect x="1.3" y="2" width="13.4" height="3" rx=".8" /><path d="M2.5 5v8.5h11V5M6 8h4" /></svg>
export const IconBubble = () => <svg {...P} strokeLinejoin="round"><path d="M2 3.7A1.7 1.7 0 0 1 3.7 2h8.6A1.7 1.7 0 0 1 14 3.7v6a1.7 1.7 0 0 1-1.7 1.7h-5L3 14v-2.8A1.7 1.7 0 0 1 2 9.7Z" /></svg>
// An agent on the person's own screen.
export const IconPointer = () => <svg {...P} strokeLinejoin="round"><path d="M3.5 2.5 13 6.6 8.9 8.4 7 12.5z" /><path d="m9.4 9.4 3.6 3.6" /></svg>
// One chat given all the room, and back beside the others.
export const IconExpand = () => <svg {...P}><path d="M9.5 3H13v3.5M13 3 9 7M6.5 13H3V9.5M3 13l4-4" /></svg>
export const IconShrink = () => <svg {...P}><path d="M12.5 6.5H9.25V3.25M9.25 6.75 13 3M3.5 9.5h3.25v3.25M6.75 9.25 3 13" /></svg>
// What plays, and what turns.
export const IconMinus = () => <svg {...P}><path d="M3 8h10" /></svg>
export const IconPause = () => <svg {...P} strokeWidth={1.75}><path d="M5.75 3.75v8.5M10.25 3.75v8.5" /></svg>
export const IconFrameBack = () => <svg {...P}><path d="M11 4v8L5.5 8zM3.75 4v8" /></svg>
export const IconFrameOn = () => <svg {...P}><path d="M5 4v8l5.5-4zM12.25 4v8" /></svg>
export const IconSound = () => <svg {...P}><path d="M2.5 6.25h2.25L8 3.5v9L4.75 9.75H2.5zM10.25 6.25a2.5 2.5 0 0 1 0 3.5M12 4.5a5 5 0 0 1 0 7" /></svg>
export const IconMuted = () => <svg {...P}><path d="M2.5 6.25h2.25L8 3.5v9L4.75 9.75H2.5zM10.25 6.5l3 3M13.25 6.5l-3 3" /></svg>
export const IconLoop = () => <svg {...P}><path d="M3 7.5V6.25A1.75 1.75 0 0 1 4.75 4.5H12.5M10.75 2.75 12.5 4.5l-1.75 1.75M13 8.5v1.25a1.75 1.75 0 0 1-1.75 1.75H3.5M5.25 13.25 3.5 11.5l1.75-1.75" /></svg>
export const IconFull = () => <svg {...P}><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></svg>
export const IconCube = () => <svg {...P} strokeLinejoin="round"><path d="M8 2.25 13 5v6l-5 2.75L3 11V5zM3 5l5 2.75L13 5M8 7.75v6" /></svg>
export const IconSpin = () => <svg {...P}><path d="M13.5 8c0 1.4-2.46 2.5-5.5 2.5S2.5 9.4 2.5 8 4.96 5.5 8 5.5c1.5 0 2.9.27 3.9.72" /><path d="m12.6 3.9-.35 2.5-2.5-.3" /></svg>
// Send now: straight to the front, past what waits.
export const IconJump = () => <svg {...P}><path d="M2.5 8h8.5M7.75 4.5 11.25 8l-3.5 3.5M13.5 3.5v9" /></svg>

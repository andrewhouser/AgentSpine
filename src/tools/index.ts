/**
 * The tool registry — the complete set of capabilities that exist. Adding a tool
 * here is the only way to give the agent a new power, and every tool is still
 * subject to the broker's allowlist + reversibility gates.
 *
 */
import type { Tool } from "../types.ts";
import { macControl } from "./mac-control.ts";
import { webSearch } from "./web-search.ts";
import { webRead } from "./web-read.ts";
import { browserControl } from "./browser.ts";
import { readFile, listDir } from "./read-file.ts";
import { searchFiles } from "./search-files.ts";
import { readMoreTool } from "./read-more.ts";
import { editFile, makeDir, moveFile, writeFile } from "./write-file.ts";
import { gmailSearch } from "./gmail.ts";
import { calendarUpcoming } from "./calendar.ts";
import { calendarFind, calendarWrite } from "./calendar-write.ts";
import { gmailTriage } from "./gmail-triage.ts";
import { gmailUnsubscribe } from "./gmail-unsubscribe.ts";
import { memorySave, memoryRecall } from "./memory.ts";
import { conversationDetail, findPastOutput, recallOutput } from "./conversation.ts";
import { notifyTool } from "./notify.ts";
import { stateGet, stateSet } from "./state.ts";
import { harnessStatus } from "./harness-status.ts";
import { reportProblem } from "./report-problem.ts";
import { scheduleCreate, scheduleDelete, scheduleList, scheduleUpdate } from "./schedule.ts";
import { weather } from "./weather.ts";
import { weatherAlerts } from "./weather-alerts.ts";
import { mlxFitModels } from "./mlx-fit.ts";
import { gitStatus } from "./git-status.ts";
import { gitWrite } from "./git-write.ts";
import { commandsList, runCommand } from "./run-command.ts";
import { lookAtFile } from "./look-at-file.ts";
import { lookAtImage } from "./look-at-image.ts";
import { digestTool } from "./digest.ts";
import { draft } from "./draft.ts";
import { subagent } from "./subagent.ts";
import { proposeChange } from "./propose-change.ts";
import { toolHelp } from "./tool-help.ts";
import { clientList, clientUpsert, timeLog, timeReportTool } from "./clients.ts";
import { sourceRead, sourcesList } from "./sources.ts";
import { focusReview, goalSave } from "./focus.ts";
import { taskAdd, taskDone, taskList, taskUpdate } from "./tasks.ts";
import { boardAdd, boardRead, boardUpdate } from "./boards.ts";
import { meetingList, meetingTag } from "./meetings.ts";
import { knowledgeClaims, knowledgeSearch } from "./knowledge.ts";
import { scaffoldIosApp } from "./scaffold-ios.ts";
import { generateImage } from "./generate-image.ts";
import { studyTools } from "./study.ts";
import { recipeTools } from "./recipes.ts";
import { profileTools } from "./profile.ts";
import { dateRemember } from "./date-remember.ts";
import { headsupStatus } from "./headsup.ts";
import { headsupKindSet } from "./headsup-kind-set.ts";
import { styleFor, styleLearn } from "./styles.ts";
import { instagramTools } from "./instagram.ts";
import { siteAudit } from "./site-audit.ts";

export const tools: Tool[] = [
  macControl,
  notifyTool,
  webSearch,
  webRead,
  sourcesList,
  sourceRead,
  browserControl,
  readFile,
  listDir,
  searchFiles,
  readMoreTool,
  writeFile,
  editFile,
  moveFile,
  makeDir,
  scaffoldIosApp,
  gmailSearch,
  gmailTriage,
  gmailUnsubscribe,
  calendarUpcoming,
  calendarFind,
  calendarWrite,
  memorySave,
  memoryRecall,
  conversationDetail,
  recallOutput,
  findPastOutput,
  stateGet,
  stateSet,
  scheduleList,
  scheduleCreate,
  scheduleUpdate,
  scheduleDelete,
  weather,
  weatherAlerts,
  mlxFitModels,
  gitStatus,
  gitWrite,
  commandsList,
  runCommand,
  lookAtImage,
  lookAtFile,
  digestTool,
  draft,
  subagent,
  taskAdd,
  taskList,
  focusReview,
  goalSave,
  meetingList,
  meetingTag,
  knowledgeClaims,
  knowledgeSearch,
  taskUpdate,
  taskDone,
  boardRead,
  boardAdd,
  boardUpdate,
  clientUpsert,
  clientList,
  timeLog,
  timeReportTool,
  generateImage,
  ...studyTools,
  ...recipeTools,
  ...profileTools,
  dateRemember,
  headsupKindSet,
  headsupStatus,
  styleFor,
  styleLearn,
  harnessStatus,
  reportProblem,
  proposeChange,
  siteAudit,
  toolHelp,
  ...instagramTools,
];

export const registry: Record<string, Tool> = Object.fromEntries(tools.map((t) => [t.name, t]));

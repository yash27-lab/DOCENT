import assert from "node:assert/strict";
import { test } from "node:test";
import { describeIntakeOutcome, describeReinspection, extractDroppedPaths, inspectInBatches, inspectPickedPaths, offsetProgress, planIntakePaths } from "../src/workspace/intake";

test("inspects a large queue in order without crossing the IPC batch limit", async () => {
  const files = Array.from({ length: 53 }, (_, index) => `/fixtures/example-${index}.pdf`);
  const batchSizes: number[] = [];
  const positions: number[][] = [];
  const results = await inspectInBatches([...files, files[0]], async (paths) => {
    batchSizes.push(paths.length);
    return paths;
  }, (offset, total) => positions.push([offset, total]));
  assert.deepEqual(batchSizes, [24, 24, 5]);
  assert.deepEqual(positions, [[0, 53], [24, 53], [48, 53]]);
  assert.deepEqual(results, {documents:files,requested:files.length,error:null,stopped:false});
});

test("does not request inspection for an empty queue", async () => {
  assert.deepEqual(await inspectInBatches([], async () => assert.fail("unexpected inspection")), {documents:[],requested:0,error:null,stopped:false});
});

test("later batches report progress within the full queue", () => {
  const progress = offsetProgress({
    stage: "Running OCR", currentFileIndex: 2, totalFiles: 5, fileName: "example.pdf",
    detail: "Reading page", ocrPage: 1, ocrPageLimit: 3
  }, 48, 53);
  assert.equal(progress.currentFileIndex, 50);
  assert.equal(progress.totalFiles, 53);
  assert.equal(progress.ocrPage, 1);
});

test("a drop ignores files without native paths and deduplicates resolved paths", () => {
  const paths = extractDroppedPaths(["", "/fixtures/example.pdf", "", "/fixtures/example.pdf"], (path) => path);
  assert.deepEqual(paths, ["/fixtures/example.pdf"]);
});

test("reinspection distinguishes completed, failed, and missing files", () => {
  assert.equal(describeReinspection(1, [{ status: "Parsed locally" }]), "Inspected 1 file again.");
  assert.equal(describeReinspection(3, [{ status: "Parsed locally" }, { status: "Error" }]),
    "Inspected 2 files again. 1 file needs attention. 1 file was not returned.");
});

test("native selections use the same bounded batches as dropped files", async () => {
  let calls = 0;
  const picked = Array.from({length: 31}, (_,index) => `/fixtures/${index}.pdf`);
  const documents = await inspectPickedPaths(async()=>picked, async(paths)=>{ calls++; return paths; });
  assert.equal(calls,2);
  assert.deepEqual(documents.documents,picked);
  assert.deepEqual((await inspectPickedPaths(async()=>[],async()=>assert.fail("Canceled picker must not inspect"))).documents,[]);
});

test("completed inspection results survive a later batch failure", async () => {
  const files = Array.from({length:50},(_,index)=>`file-${index}`);
  let calls = 0;
  const result = await inspectInBatches(files,async(paths)=>{ if (++calls===2) throw new Error("Disconnected"); return paths; });
  assert.deepEqual(result.documents,files.slice(0,24));
  assert.equal(result.requested,50);
  assert.equal(result.error,"Disconnected");
});

test("stopping after a group preserves its results and does not start another group", async () => {
  const files = ["a","b","c","d","e","f"];
  let stop = false;
  const result = await inspectInBatches(files,async(paths)=>{ stop=true; return paths; },undefined,{batchSize:2,shouldStop:()=>stop});
  assert.deepEqual(result.documents,["a","b"]);
  assert.equal(result.stopped,true);
  assert.equal(result.requested,6);
});

test("intake planning never reads documents that cannot fit in the queue", () => {
  const old = "/fixtures/old.pdf";
  const plan = planIntakePaths(["/fixtures/unsupported.exe","/fixtures/new.PNG",old,"/fixtures/extra.pdf","/fixtures/new.PNG"],[old],2);
  assert.deepEqual(plan,{paths:["/fixtures/new.PNG",old],unsupported:1,overCapacity:1});
  const full = planIntakePaths(["/fixtures/new.pdf",old],[old],1);
  assert.deepEqual(full.paths,[old]);
});

test("one invalid dropped item cannot discard valid local files", () => {
  assert.deepEqual(extractDroppedPaths(["/fixtures/a.pdf","invalid","/fixtures/b.pdf"], value => {
    if (value==="invalid") throw new Error("No native file");
    return value;
  }),["/fixtures/a.pdf","/fixtures/b.pdf"]);
});

test("intake messages account for partial results and failures even when some files did return", () => {
  const messages = describeIntakeOutcome({documents:[{status:"Parsed locally"},{status:"Error"}],requested:4,error:"disconnected",stopped:false},
    {paths:[],unsupported:1,overCapacity:2});
  assert.deepEqual(messages,["Inspection stopped: disconnected","2 files were not returned.","1 file needs attention.",
    "1 unsupported file skipped.","2 files skipped because the queue is full."]);
  assert.deepEqual(describeIntakeOutcome({documents:[],requested:0,error:null,stopped:false}),[]);
});

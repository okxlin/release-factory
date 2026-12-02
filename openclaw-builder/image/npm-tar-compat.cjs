'use strict';

// npm's reviewed bundles consume the v7 Node-stream interface. Keep that
// interface while all archive parsing and extraction use the reviewed tar v8.
// https://github.com/isaacs/node-tar/releases/tag/v8.0.0
const { Readable, Writable } = require('node:stream');
// Both reviewed npm versions already declare this sibling dependency. Its
// synchronous entry events are required by npm pack/stage and libnpmdiff.
const { Minipass } = require('../minipass');
const tar = require('./dist/commonjs/server/index.min.js');

const commonOptions = ['cwd', 'C', 'file', 'f', 'sync', 'strict', 'onwarn'];
const optionKeys = {
  create: new Set([...commonOptions, 'prefix', 'portable', 'gzip', 'z', 'filter', 'mtime', 'noMtime']),
  extract: new Set([...commonOptions, 'input', 'noChmod', 'chmod', 'noMtime', 'filter', 'strip',
    'umask', 'preserveOwner', 'dmode', 'fmode', 'uid', 'gid', 'forceChown']),
  list: new Set([...commonOptions, 'input', 'filter', 'onEntry', 'onentry', 'onReadEntry']),
};

function optionsFor(operation, options, files, argumentCount) {
  if (argumentCount > 2 || !Array.isArray(files) || !files.every(file => typeof file === 'string')) {
    throw new TypeError('npm tar compatibility does not support legacy callbacks or non-path operands');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('npm tar options must be an object');
  }
  for (const name of Object.keys(options)) {
    if (!optionKeys[operation].has(name)) throw new TypeError(`unsupported npm tar ${operation} option: ${name}`);
  }
  const opts = Object.assign(Object.create(null), options);
  if (opts.sync !== undefined && typeof opts.sync !== 'boolean') throw new TypeError('npm tar sync must be boolean');
  if (opts.filter != null) {
    if (typeof opts.filter !== 'function') throw new TypeError('npm tar filter must be a function');
    const filter = opts.filter;
    opts.filter = (...args) => {
      const result = filter(...args);
      if (result && typeof result.then === 'function') {
        Promise.resolve(result).catch(() => {});
        throw new TypeError('npm tar filters must be synchronous');
      }
      return result;
    };
  }
  return opts;
}

const concatenate = async stream => {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

function create(options = {}, files = []) {
  const opts = optionsFor('create', options, files, arguments.length);
  const sync = opts.sync;
  delete opts.sync;
  if (opts.file || opts.f) {
    return sync ? tar.createSync(opts, files) : tar.create(opts, files);
  }
  const stream = sync ? Readable.from(tar.createSync(opts, files), { objectMode: false })
    : Readable.fromWeb(tar.create(opts, files));
  stream.concat = () => concatenate(stream);
  return stream;
}

class ArchiveInput extends Writable {
  constructor(operation, options, files) {
    super();
    this.run = operation;
    this.options = options;
    this.files = files;
    this.cancel = new AbortController();
  }

  initialize() {
    if (this.writer) return;
    const input = new TransformStream();
    this.writer = input.writable.getWriter();
    this.reader = input.readable.getReader();
    const source = {
      next: () => {
        const read = this.reader.read();
        this.inputRead = read;
        return read.finally(() => {
          if (this.inputRead === read) this.inputRead = undefined;
        });
      },
      return: () => {
        // tar stops at its EOF blocks, before a registry response necessarily
        // ends. Drain the transport without cancelling this stream's writer.
        // Keeping the same reader preserves backpressure and observes errors
        // from the remaining input rather than reporting extraction early.
        if (!this.drained) {
          this.drained = (async () => {
            try {
              while (!(await this.reader.read()).done) { /* discard transport tail */ }
            } finally {
              // The gzip feeder can still have one input read in flight.
              await this.inputRead?.catch(() => {});
              this.reader.releaseLock();
            }
          })();
          this.drained.catch(error => this.destroy(error));
        }
        return { value: undefined, done: true };
      },
      [Symbol.asyncIterator]() { return this; },
    };
    this.operation = Promise.resolve().then(() =>
      this.run({ ...this.options, input: source }, this.files, this.cancel.signal));
    // Install the rejection handler before a consumer can pipe into us. The
    // Node error event remains the consumer's single failure signal.
    this.operation.catch(error => this.destroy(error));
  }

  _write(chunk, encoding, callback) {
    this.initialize();
    this.writer.write(chunk).then(() => callback(), callback);
  }

  _final(callback) {
    if (this.bufferParsed) {
      callback();
      this.emit('end');
      return;
    }
    this.initialize();
    this.writer.close().then(() => this.operation).then(() => this.drained).then(() => {
      callback();
      this.emit('end'); // pacote waits for extraction, rather than input EOF.
    }, callback);
  }

  _destroy(error, callback) {
    this.cancel.abort(error ?? new Error('npm tar input closed'));
    if (!this.writer) return callback(error);
    this.writer.abort(error).catch(() => {})
      .then(() => this.reader.cancel(error).catch(() => {}))
      .then(() => this.inputRead?.catch(() => {}))
      .then(() => this.drained?.catch(() => {}))
      .then(() => { this.reader.releaseLock(); callback(error); }, callback);
  }
}

function extract(options = {}, files = []) {
  const opts = optionsFor('extract', options, files, arguments.length);
  const sync = opts.sync;
  delete opts.sync;
  if (opts.file || opts.f || opts.input) {
    return sync ? tar.extractSync(opts, files) : tar.extract(opts, files);
  }
  if (sync) throw new TypeError('npm tar compatibility requires file/input for synchronous extraction');
  return new ArchiveInput((input, paths) => tar.extract(input, paths), opts, files);
}

function listingOptions(options) {
  const { onEntry, onentry, onReadEntry, filter, ...opts } = options;
  return { opts, filter, onEntry: onEntry ?? onentry ?? onReadEntry };
}

function entryStream(entry, filter, onEntry) {
  const stream = Object.assign(new Minipass(), entry);
  try {
    const selected = filter ? filter(stream.path, stream) : true;
    const result = selected ? onEntry?.(stream) : undefined;
    if (result && typeof result.then === 'function') {
      Promise.resolve(result).catch(() => {});
      throw new TypeError('npm tar entry callbacks must be synchronous');
    }
    const read = selected && (stream.flowing || stream.listenerCount('data') || stream.listenerCount('readable'));
    return { stream, read };
  } catch (error) {
    stream.destroy();
    throw error;
  }
}

function listSync(options, files) {
  const { opts, filter, onEntry } = listingOptions(options);
  return tar.listSync({ ...opts, onEntry(entry) {
    const { stream, read } = entryStream(entry, filter, onEntry);
    if (read) for (const chunk of entry.body) stream.write(Buffer.from(chunk));
    stream.end();
    stream.resume();
  } }, files);
}

function waitForDrain(stream, error) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      stream.removeListener('drain', drained);
      stream.removeListener('error', failed);
      stream.removeListener('close', closed);
    };
    const drained = () => { cleanup(); resolve(); };
    const failed = reason => { cleanup(); reject(reason); };
    const closed = () => failed(error() ?? new Error('npm tar entry closed before draining'));
    stream.once('drain', drained);
    stream.once('error', failed);
    stream.once('close', closed);
    if (stream.destroyed) closed();
  });
}

function listAsync(options, files, signal) {
  const { opts, filter, onEntry } = listingOptions(options);
  return tar.list({ ...opts, async onEntry(entry) {
    const { stream, read } = entryStream(entry, filter, onEntry);
    let error;
    const failed = reason => { error = reason; };
    const cancelled = () => stream.destroy();
    stream.on('error', failed);
    signal?.addEventListener('abort', cancelled, { once: true });
    try {
      if (signal?.aborted) cancelled();
      if (read) {
        for await (const chunk of entry.body) {
          if (stream.destroyed) throw error ?? signal?.reason ?? new Error('npm tar entry closed');
          if (!stream.write(Buffer.from(chunk))) {
            await waitForDrain(stream, () => error ?? signal?.reason);
          }
        }
      }
      if (signal?.aborted) throw signal.reason;
      stream.end();
      stream.resume();
    } finally {
      signal?.removeEventListener('abort', cancelled);
      stream.removeListener('error', failed);
      stream.destroy();
    }
  } }, files);
}

class ArchiveList extends ArchiveInput {
  end(chunk, encoding, callback) {
    if (!this.writer && chunk instanceof Uint8Array && !this.writableEnded) {
      // npm immediately reads metadata and diff refs after .end(Buffer).
      // The patched v8 sync parser preserves that ordering without retaining
      // archive bodies when the callback only inspects entry metadata.
      try {
        listSync({ ...this.options, input: chunk }, this.files);
        this.bufferParsed = true;
      } catch (error) {
        this.destroy(error);
        return this;
      }
      return super.end(typeof encoding === 'function' ? encoding : callback);
    }
    return super.end(chunk, encoding, callback);
  }
}

function list(options = {}, files = []) {
  const opts = optionsFor('list', options, files, arguments.length);
  const sync = opts.sync;
  delete opts.sync;
  if (opts.file || opts.f || opts.input) {
    return sync ? listSync(opts, files) : listAsync(opts, files);
  }
  if (sync) throw new TypeError('npm tar compatibility requires file/input for synchronous listing');
  return new ArchiveList(listAsync, opts, files);
}

module.exports = { ...tar };
module.exports.create = create;
module.exports.c = create;
module.exports.extract = extract;
module.exports.x = extract;
module.exports.list = list;
module.exports.t = list;

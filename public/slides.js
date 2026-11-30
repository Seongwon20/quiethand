// PDF.js로 발표 자료를 canvas에 그린다
(function () {
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  let libPromise;

  function loadLib() {
    if (!libPromise) {
      libPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = PDFJS + 'pdf.min.js';
        script.onload = () => {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
          resolve(window.pdfjsLib);
        };
        script.onerror = () => { libPromise = null; reject(new Error('PDF 뷰어를 불러오지 못했어요.')); };
        document.head.appendChild(script);
      });
    }
    return libPromise;
  }

  async function countPages(file) {
    const lib = await loadLib();
    const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = doc.numPages;
    doc.destroy();
    return pages;
  }

  function createViewer(canvas) {
    let doc = null;
    let task = null;
    let wanted = 0;
    let loadSeq = 0;

    // 늦게 끝난 이전 로드는 버리고 null을 돌려준다
    async function load(url) {
      const seq = ++loadSeq;
      const lib = await loadLib();
      const old = doc;
      doc = null;
      if (old) old.destroy();
      const next = await lib.getDocument(url).promise;
      if (seq !== loadSeq) { next.destroy(); return null; }
      doc = next;
      return doc.numPages;
    }

    async function show(n) {
      const current = doc;
      if (!current) return;
      wanted = n;
      let page;
      try {
        page = await current.getPage(n);
      } catch (err) {
        if (current !== doc) return; // 그 사이 자료가 바뀜
        throw err;
      }
      if (wanted !== n || current !== doc) return; // 그 사이 다른 페이지나 자료로 넘어감
      if (task) task.cancel();
      const box = canvas.parentElement.getBoundingClientRect();
      const base = page.getViewport({ scale: 1 });
      const fit = Math.min(box.width / base.width, (box.height || Infinity) / base.height);
      const viewport = page.getViewport({ scale: fit * (window.devicePixelRatio || 1) });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
      try {
        await task.promise;
      } catch (err) {
        if (err && err.name !== 'RenderingCancelledException') throw err;
      }
    }

    return { load, show, get pages() { return doc ? doc.numPages : 0; } };
  }

  window.QHSlides = { loadLib, countPages, createViewer };
})();

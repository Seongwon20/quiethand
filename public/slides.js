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

    async function load(url) {
      const lib = await loadLib();
      if (doc) doc.destroy();
      doc = await lib.getDocument(url).promise;
      return doc.numPages;
    }

    async function show(n) {
      if (!doc) return;
      wanted = n;
      const page = await doc.getPage(n);
      if (wanted !== n) return; // 그 사이 다른 페이지로 넘어감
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

# BRATS dataset reader

A web page for looking through brain tumour MRI scans. It opens NIfTI files laid out like the brain tumour set of the Medical Segmentation Decathlon and shows each scan in three directions and in 3D, with the tumour marked.

It runs entirely in the browser. There is nothing to install, and your files are read on your computer and never uploaded.

**For research only, not for diagnosis or treatment.**

## What it does

- Shows axial, coronal, sagittal and 3D views together, linked by one crosshair.
- Opens a whole folder of subjects and lists each one with its tumour volume.
- Draws the labelled tumour regions on the slices and in 3D, with their volumes in millilitres.
- Estimates the tumour when a scan has no label file, and shows it in 3D.
- Saves pictures and a table of tumour volumes.

```text
Dataset/
├── dataset.json    names of the channels and labels (optional)
├── imagesTr/       scans that have labels
├── labelsTr/       the label files, under the same names
└── imagesTs/       test scans, which have no labels
```

Each scan is one `.nii.gz` file with four channels: FLAIR, T1w, T1gd and T2w. In a label file, every voxel has one of these values:

| Value | Region | Colour in the reader |
| --- | --- | --- |
| 0 | No tumour | Not drawn |
| 1 | Edema | Blue |
| 2 | Non-enhancing tumour | Pink |
| 3 | Enhancing tumour | Yellow |

Other NIfTI scans (`.nii` or `.nii.gz`) open as well, including scans that keep each channel in its own file, with endings such as `_flair`, `_t1`, `_t1ce` and `_t2`.

## How to use it

### Open scans

1. Choose **Open scan folder** for many subjects, or **Open scan files** for one. You can also drop files or folders onto the page.
2. Pick a subject in the **Cases** list on the left. With six scans or more, you can search the list, show only labelled or test scans, and sort by tumour size.

### Add labels

If the folder you opened also holds `labelsTr`, the labels are already there. Otherwise, use the buttons in the right panel:

- **Label folder** gives each open scan the label file with the same name. Capitals, punctuation and endings such as `_seg` don't matter.
- **Label file** adds one file. It goes to the scan with the same name or, if no name matches, to the scan you are viewing.

A label file must have the same size in voxels as its scan.

### Look around

- **Planes** shows the three slice directions and 3D. Each slice view has its own slider at the lower right.
- **Channels** shows the same slice in every channel.
- **Film sheet** shows many slices at once, of the whole brain or only the tumour.
- **Glass** and **Cutaway** change the 3D view. Glass shows the tumour inside a see-through brain. Cutaway opens the brain down to the crosshair.
- **Measure** gives a distance in millimetres when you drag on a slice.

In the right panel you can show or hide each tumour region, set the contrast and colour scale, and read the position and region at the crosshair.

### Save

- **Save image** saves the views on screen as a PNG, with the scan's name, channel and region volumes written underneath.
- **Save volumes as CSV**, below the case list, saves one row for each labelled scan, with the volume of every region and the total in millilitres.

## Mouse and keyboard

| Action | What it does |
| --- | --- |
| Click or drag on a slice | Moves the crosshair |
| Drag in 3D | Turns the brain |
| Scroll | Next or previous slice; in 3D, zooms |
| `Ctrl` + scroll | Zooms a slice |
| Right-drag on a slice | Changes contrast and brightness |
| `Shift` + drag | Moves a zoomed slice |
| Double-click | Shows that view alone, and back |
| `↑` `↓` | One slice up or down |
| `PgUp` `PgDn` | Ten slices up or down |
| `N` `P` | Next or previous case |
| `1` to `9` | Channel |
| `L` | Labels on or off |
| `O` | Labels filled or outlined |
| `M` | Measure |
| `C` | Crosshair on or off |
| `+` `-` `0` | Zoom in, zoom out, fit |
| `F` | Shows the view under the pointer alone, and back |
| `Esc` | Stops measuring, or leaves a single view |

## Scans without labels

When a scan has no label file, the reader estimates the tumour from the four channels and shows it in 3D as a white shape. The slices stay unmarked. This takes a few seconds and needs all four channels, with voxels of about 1 mm.

Three small neural networks run one after the other. The first looks at the brain in 2 mm steps, the second looks again knowing what the first found nearby, and the third redraws the edges at 1 mm. They were trained on 110 labelled scans of this dataset.

The estimate was then checked on 150 labelled scans of patients it was not trained on. The Dice score measures overlap, and 1 is a perfect match:

| Compared | Scans | Average Dice score |
| --- | --- | --- |
| Estimate and label file, all scans | 150 | 0.87 |
| Estimate and label file, the scans it was least certain about | 19 | 0.72 |
| Estimate and label file, the other scans | 131 | 0.89 |
| Two label files of the same scan | 71 | 0.91 |

The last row is there for comparison: 71 scans are in the dataset twice, each time with its own label file.

The estimate covers the whole tumour, swelling included. It can miss tumour or mark healthy tissue. When it is less certain than usual, the 3D view says "low certainty".

## Good to know

- After you reload the page, open your folder again. A web page can't keep access to your files, but the reader remembers your view settings.
- When you choose a folder, the browser may ask whether to upload its files. That is the browser's standard wording. The files are only read in the tab.
- The patient's right is shown on the left, as radiologists view scans. Turn off **Patient's right on the left** to swap the sides.
- Scans stored as `.hdr` and `.img` pairs can't be opened.

## Project files

| File | What it holds |
| --- | --- |
| `index.html` | The page: layout, styles and text |
| `app.js` | Opening files, matching labels, the views and their controls |
| `reader.js` | Reading NIfTI files in the background, so the page doesn't freeze |
| `view3d.js` | The 3D view |
| `estimate.js` | The tumour estimate |
| `model.js` | The trained networks that the estimate uses |
| `front.js` | The brain on the front page |

## Credits

The scans and labels come from the brain tumour set of the [Medical Segmentation Decathlon](http://medicaldecathlon.com), released under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The cases are the same as in the BraTS challenges of 2016 and 2017.

> Antonelli M, Reinke A, Bakas S, et al. The Medical Segmentation Decathlon. *Nature Communications* 13, 4128 (2022). [doi:10.1038/s41467-022-30695-9](https://doi.org/10.1038/s41467-022-30695-9)

The tumour estimate was trained on scans from that set, and the brain on the front page is traced from one of them, BRATS_084. Please keep this credit if you share the reader.

The typeface is Atkinson Hyperlegible Next, from Google Fonts.

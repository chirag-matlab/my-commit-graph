![My Commit Graph. Git, but you can see it.](docs/readme/poster.png)

# My Commit Graph

A Git graph in your editor, for the moments when Git gets confusing.

**[VS Code](https://marketplace.visualstudio.com/items?itemName=ChiragKachhela.my-commit-graph)** · **[Cursor, Windsurf, VSCodium](https://open-vsx.org/extension/ChiragKachhela/my-commit-graph)** · [Full guide](docs/guide.md) · [Changelog](CHANGELOG.md)

![What just happened? I committed on the wrong branch. Who changed this line, and why? I want that commit gone. What is different from main?](docs/readme/questions.png)

Click what fits your moment.

<details open>
<summary><b>I committed on the wrong branch</b></summary>
<br>

1. Drag the commit onto the right branch, and confirm.
2. Right-click the commit on the wrong branch and choose **Delete Commit…**

You stay on your branch the whole time, and nothing is pushed. Both steps offer **Undo**. If the commit is already on the remote, choose **Revert Instead** in step 2, which is safer for your team.

![Drag a commit onto a branch](docs/cherry-pick.gif)

</details>

<details>
<summary><b>Who changed this line, and why?</b></summary>
<br>

Put the cursor on the line. Rest the mouse on the grey text for the full message and what changed.

![Who changed this line, and why](docs/line-blame.gif)

</details>

<details>
<summary><b>I want that commit gone, but not my work</b></summary>
<br>

1. Right-click the commit and choose **Delete Commit…**
2. Choose **Delete, Keep Changes**.

The commit goes, and its changes stay in your files as uncommitted changes. **Undo** brings it back.

![Right-click a commit, choose Delete Commit, then Delete, Keep Changes. Its file is now in your uncommitted changes](docs/readme/delete-keep-changes.gif)

</details>

<details>
<summary><b>What is different from main?</b></summary>
<br>

Right-click any file or folder and choose **Git > Compare with Branch…**

![Compare a folder with a branch](docs/compare.gif)

</details>

<details>
<summary><b>My team pushed. What am I about to get?</b></summary>
<br>

Commits to pull are dashed, in the color of your branch. Click one to see its changes. Then click **↓ 3 to pull** to take all of them, or right-click one and choose **Pull Up to Here**.

![Click a dashed commit to see its changes, then click 3 to pull](docs/readme/pull.gif)

</details>

<details>
<summary><b>I just want to look around</b></summary>
<br>

Click **Graph** in the bottom bar, or press <kbd>Cmd</kbd>+<kbd>Alt</kbd>+<kbd>G</kbd> (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>G</kbd> on Windows and Linux). Only your own branch has color, so you find yourself at once.

![Compact and Timeline views](docs/views.gif)

</details>

Everything runs on your computer with your own Git. No account is needed. [MIT license](LICENSE).
